const { MAX_FILE, mediaType } = require('./protocol')
const { setTimeout: delay } = require('node:timers/promises')

function parseMessage(content) {
  const [first, ...rest] = String(content || '').split('\n')
  if (!/^!ecran(?:\s|$)/i.test(first)) return { text: content }
  const [, seconds, size, position, caption, volume] = first.trim().split(/\s+/)
  return { seconds, size, position, caption, volume, text: rest.join('\n') }
}

function discordSource(message, options) {
  const file = message.attachments.find(item => mediaType(item.name))
  if (file) return { file }
  const text = options.text || ''
  const link = /https:\/\/[^\s<>]+/i.exec(text)?.[0]
  for (const embed of message.embeds || []) {
    const candidates = [embed.video?.url, embed.image?.url, embed.thumbnail?.url]
    const media = candidates.find(url => {
      try { return ['video', 'audio', 'image'].includes(mediaType(new URL(url).pathname)?.split('/')[0]) } catch { return false }
    })
    if (media) return { link, media }
  }
  return { link, media: link }
}

async function forwardDiscordMessage(message, relay, signal, limit = MAX_FILE) {
  const options = parseMessage(message.content)
  const { file, link, media } = discordSource(message, options)
  if (file) {
    if (file.size > limit) throw new Error('La pièce jointe dépasse la limite du salon Live-Chat.')
    const url = new URL(file.url)
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !['cdn.discordapp.com', 'media.discordapp.net'].includes(url.hostname)) {
      throw new Error('Adresse de pièce jointe Discord invalide.')
    }
    if (relay.publishLink) return relay.publishLink(options, url.href, signal)
    const response = await fetch(url, {
      redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(10 * 60_000)])
    })
    if (!response.ok || !response.body) throw new Error('La pièce jointe est indisponible.')
    try {
      return await relay.publishStream(options, mediaType(file.name), response.body, file.size)
    } finally {
      if (!response.body.locked) await response.body.cancel().catch(() => {})
    }
  }
  if (media && relay.publishLink) {
    const caption = link ? options.text.replace(link, '').trim() : options.text
    try {
      return await relay.publishLink({ ...options, text: caption }, media, signal)
    } catch (error) {
      // Links to ordinary web pages still appear as text on the overlay.
      if (signal.aborted || error.status !== 422 || !options.text?.trim()) throw error
    }
  }
  if (options.text?.trim()) return relay.publish(options)
  if (message.attachments.size) throw new Error('Format de pièce jointe non pris en charge.')
}

async function connectDiscord({ token, channel, guild, webhook, limit }, relay, report) {
  const { Client, Events, GatewayIntentBits } = require('discord.js')
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent]
  })
  const pending = []
  let running = false
  const shutdown = new AbortController()
  client.on(Events.Error, () => report('Discord a rencontré une erreur de connexion.'))
  client.on(Events.ShardDisconnect, () => report('Discord déconnecté. Reconnexion en cours…'))
  client.on(Events.ShardResume, () => report('Discord reconnecté.'))
  client.once(Events.ClientReady, async ready => {
    try {
      const target = await ready.channels.fetch(channel)
      report(target?.isTextBased() && (!guild || target.guildId === guild)
        ? 'Discord connecté au salon.'
        : 'Salon Discord introuvable.')
    } catch {
      report('Le bot ne peut pas accéder à ce salon Discord.')
    }
  })
  async function drain() {
    running = true
    try {
      while (pending.length && !shutdown.signal.aborted) {
        const message = pending.shift()
        try {
          for (let attempt = 0; ; attempt++) {
            try {
              await forwardDiscordMessage(message, relay, shutdown.signal, limit)
              break
            } catch (error) {
              if (error.status !== 429 || attempt >= 5) throw error
              await delay(4000, undefined, { signal: shutdown.signal })
            }
          }
        } catch (error) {
          if (!shutdown.signal.aborted) report('Discord · ' + error.message)
        }
      }
    } finally {
      running = false
    }
  }
  client.on(Events.MessageCreate, message => {
    if (message.channelId !== channel || (guild && message.guildId !== guild) ||
        (webhook && message.webhookId !== webhook)) return
    if (message.author.bot && !message.webhookId) return
    if (pending.length >= 16) return report('La file des messages Discord est pleine.')
    pending.push(message)
    if (!running) void drain()
  })
  const close = () => {
    shutdown.abort()
    void client.destroy()
  }
  try {
    await client.login(token)
    return close
  } catch {
    close()
    throw new Error('Connexion Discord refusée. Vérifie le jeton et le réglage Message Content Intent.')
  }
}

module.exports = { connectDiscord, parseMessage, forwardDiscordMessage }
