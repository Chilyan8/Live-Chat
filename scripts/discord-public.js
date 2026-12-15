const fs = require('node:fs/promises')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { connectDiscord } = require('../src/discord')
const { localToken } = require('../src/room-access')
const { sendRequest, sendLink, jsonPost } = require('../src/send')
const { PUBLIC_ROOM_FILE_LIMIT } = require('../src/protocol')

const configPath = path.join(process.env.LOCALAPPDATA || '', 'Live-Chat', 'discord-public.json')
const shutdown = new AbortController()
const localOrigin = 'http://127.0.0.1:37121'

async function credentials() {
  const config = await fs.readFile(configPath, 'utf8').then(JSON.parse).catch(() => null)
  if (!config || !/^\d{17,22}$/.test(config.channel) || !/^\d{17,22}$/.test(config.guild) ||
      typeof config.encryptedToken !== 'string') {
    throw new Error('Configure le bot Discord sur ce PC avant de lancer la passerelle.')
  }
  const command = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Security',
    '$encrypted = [Convert]::FromBase64String([Console]::In.ReadToEnd())',
    '$bytes = [Security.Cryptography.ProtectedData]::Unprotect($encrypted, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)',
    'try { [Console]::Write([Text.Encoding]::UTF8.GetString($bytes)) }',
    'finally { [Array]::Clear($bytes, 0, $bytes.Length) }'
  ].join('\n')
  let token
  try {
    token = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
      input: config.encryptedToken, encoding: 'utf8', windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'], timeout: 8000
    }).trim()
  } catch {
    throw new Error('Le jeton Discord doit être configuré avec le même compte Windows.')
  }
  if (!token) throw new Error('Le jeton du bot Discord est vide.')
  return { token, channel: config.channel, guild: config.guild, limit: PUBLIC_ROOM_FILE_LIMIT }
}

function publicRelay(key) {
  const room = { origin: localOrigin, key, abort: shutdown }
  return {
    publish: options => sendRequest(room, '/webhook', jsonPost(options)),
    publishLink: (options, url) => sendLink(room, url, options, 'webhook')
  }
}

async function main() {
  const config = await credentials()
  const health = await fetch(localOrigin + '/health', { signal: AbortSignal.timeout(3000) }).catch(() => null)
  if (!health?.ok) throw new Error('Démarre le relais du salon public sur ce PC.')
  const key = await localToken(path.join(path.dirname(configPath), 'discord-relay.key'))
  const disconnect = await connectDiscord(config, publicRelay(key), message => console.log(message))
  if (shutdown.signal.aborted) disconnect()
  else shutdown.signal.addEventListener('abort', disconnect, { once: true })
}

for (const name of ['SIGINT', 'SIGTERM']) process.on(name, () => shutdown.abort())
main().catch(error => {
  if (!shutdown.signal.aborted) {
    console.error(error.message)
    process.exitCode = 1
  }
})
