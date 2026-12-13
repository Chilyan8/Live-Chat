const { MAX_FILE, mediaType } = require('./protocol')

function parseMessage(content) {
  const [first, ...rest] = String(content || '').split('\n')
  if (!/^!ecran(?:\s|$)/i.test(first)) return { text: content }
  const [, seconds, size, position, caption, volume] = first.trim().split(/\s+/)
  return { seconds, size, position, caption, volume, text: rest.join('\n') }
}

async function connectDiscord({ token, channel, webhook }, relay, report) {
  const { Client, Events, GatewayIntentBits } = require('discord.js')
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent]
  })
  let busy = false
  const shutdown = new AbortController()
  client.on(Events.Error, () => report('Discord a rencontré une erreur de connexion.'))
  client.on(Events.ShardDisconnect, () => report('Discord déconnecté. Reconnexion en cours…'))
  client.on(Events.ShardResume, () => report('Discord reconnecté.'))
  client.once(Events.ClientReady, async ready => {
    try {
      const target = await ready.channels.fetch(channel)
      report(target?.isTextBased() ? 'Discord connecté au salon.' : 'Salon Discord introuvable.')
    } catch {
      report('Le bot ne peut pas accéder à ce salon Discord.')
    }
  })
  client.on(Events.MessageCreate, async message => {
    if (message.channelId !== channel || (webhook && message.webhookId !== webhook)) return
    if (message.author.bot && !message.webhookId) return
    if (busy) return report('Discord reçoit déjà un fichier. Renvoie le dernier message.')
    const options = parseMessage(message.content)
    if (!message.attachments.size && !options.text?.trim()) return
    busy = true
    try {
      const file = message.attachments.find(item => mediaType(item.name))
      if (!file) {
        if (message.attachments.size && !options.text?.trim()) throw new Error('Format non pris en charge.')
        relay.publish(options)
        return
      }
      if (file.size > MAX_FILE) throw new Error('Le fichier dépasse 2 Go.')
      const url = new URL(file.url)
      if (url.protocol !== 'https:' || !['cdn.discordapp.com', 'media.discordapp.net'].includes(url.hostname)) {
        throw new Error('Adresse de pièce jointe Discord invalide.')
      }
      const response = await fetch(url, {
        redirect: 'error', signal: AbortSignal.any([shutdown.signal, AbortSignal.timeout(30 * 60_000)])
      })
      if (!response.ok || !response.body) throw new Error('La pièce jointe est indisponible.')
      await relay.publishStream(options, mediaType(file.name), response.body, file.size)
    } catch (error) {
      if (!shutdown.signal.aborted) report('Discord · ' + error.message)
    } finally {
      busy = false
    }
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

module.exports = { connectDiscord, parseMessage }
