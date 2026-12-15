const { spawn, execFileSync } = require('node:child_process')
const path = require('node:path')
const { createInterface } = require('node:readline')
const { mkdtempSync, rmSync } = require('node:fs')
const { localToken } = require('../src/room-access')
const { tmpdir } = require('node:os')
const { setTimeout: delay } = require('node:timers/promises')
const { startRelay } = require('../src/relay')
const { REPOSITORY, DIRECTORY_BRANCH, DIRECTORY_FILE, validPublicOrigin, publicRoomEntry } = require('../src/public-room')
const { AUTOMATIC_UPDATE_VERSION, checkForUpdate, compareVersions } = require('../src/updates')

const root = path.resolve(__dirname, '..')
const stop = new AbortController()
const api = 'https://api.github.com/repos/' + REPOSITORY
const directoryRoute = '/contents/' + DIRECTORY_FILE

function credential() {
  const raw = execFileSync('git', ['credential', 'fill'], {
    cwd: root, encoding: 'utf8', windowsHide: true,
    input: 'protocol=https\nhost=github.com\npath=' + REPOSITORY + '.git\n\n',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' }
  })
  const token = raw.split(/\r?\n/).find(line => line.startsWith('password='))?.slice(9)
  if (!token) throw new Error('Connecte d’abord Git à GitHub sur le PC hôte.')
  return token
}

async function github(token, route, method = 'GET', data) {
  const response = await fetch(api + route, {
    method, redirect: 'error',
    signal: AbortSignal.any([stop.signal, AbortSignal.timeout(15_000)]),
    headers: {
      Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json'
    },
    body: data === undefined ? undefined : JSON.stringify(data)
  })
  if (response.status === 404 && method === 'GET') return null
  if (!response.ok) throw new Error('GitHub a renvoyé HTTP ' + response.status + '.')
  return response.json()
}

async function publishDirectory(token, origin, key) {
  const entry = { version: 1, origin, key }
  publicRoomEntry(entry)
  const ref = await github(token, '/git/ref/heads/' + DIRECTORY_BRANCH)
  if (!ref) {
    const main = await github(token, '/git/ref/heads/main')
    if (!main?.object?.sha) throw new Error('Branche principale GitHub introuvable.')
    await github(token, '/git/refs', 'POST', { ref: 'refs/heads/' + DIRECTORY_BRANCH, sha: main.object.sha })
  }
  const previous = await github(token, directoryRoute + '?ref=' + DIRECTORY_BRANCH)
  await github(token, directoryRoute, 'PUT', {
    branch: DIRECTORY_BRANCH,
    message: 'Actualiser l’adresse du salon public Live-Chat',
    content: Buffer.from(JSON.stringify(entry) + '\n').toString('base64'),
    ...(previous?.sha ? { sha: previous.sha } : {})
  })
}

function openTunnel(origin, identity) {
  const { port } = new URL(origin)
  const child = spawn('ssh.exe', [
    '-4', '-F', 'none', '-T', '-p', '443', '-i', identity,
    '-o', 'BatchMode=yes', '-o', 'IdentityAgent=none', '-o', 'IdentitiesOnly=yes',
    '-o', 'StrictHostKeyChecking=yes', '-o', 'UserKnownHostsFile=scripts/pinggy.hosts',
    '-o', 'ExitOnForwardFailure=yes', '-o', 'ConnectTimeout=15',
    '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3',
    '-R', '80:127.0.0.1:' + port, 'livechat@free.pinggy.io'
  ], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let publicOrigin
  let exited = false
  createInterface({ input: child.stdout }).on('line', line => {
    const candidate = line.trim()
    if (!validPublicOrigin(candidate)) return
    publicOrigin = candidate
    console.log('Tunnel Pinggy · ' + candidate)
  })
  child.stderr.resume()
  child.once('error', error => { exited = true; console.error(error.message) })
  child.once('exit', () => { exited = true })
  return { child, origin: () => publicOrigin, exited: () => exited }
}

async function healthy(origin) {
  try {
    const response = await fetch(origin + '/health', {
      redirect: 'error', signal: AbortSignal.any([stop.signal, AbortSignal.timeout(12_000)])
    })
    return response.ok && (await response.json()).ok === true
  } catch {
    return false
  }
}

async function main() {
  const token = credential()
  // Pinggy media headers require this client version even when GitHub is offline.
  let minimum = '1.7.2'
  const checkVersion = async () => {
    const release = await checkForUpdate('0.0.0').catch(() => null)
    if (release && compareVersions(release.version, AUTOMATIC_UPDATE_VERSION) >= 0 &&
        compareVersions(release.version, minimum) === 1) {
      minimum = release.version
      console.log('Version minimale du salon public · ' + minimum)
    }
  }
  console.log('Version du relais · ' + require('../package.json').version)
  await checkVersion()
  const data = path.join(process.env.LOCALAPPDATA || root, 'Live-Chat')
  const ownerKey = await localToken(path.join(data, 'room-owner.key'))
  const webhook = await localToken(path.join(data, 'discord-relay.key'))
  const relay = await startRelay({
    publicRoom: true, port: 37121, webhook, minimumVersion: () => minimum,
    moderation: compareVersions(minimum, '1.8.0') >= 0
      ? { ownerKey, file: path.join(data, 'public-moderation.json') } : undefined
  })
  const versionTimer = setInterval(checkVersion, 3 * 60_000)
  const temp = mkdtempSync(path.join(tmpdir(), 'live-chat-ssh-'))
  try {
    // Anonymous SSH login, independent of the host's personal keys.
    const identity = path.join(temp, 'session')
    execFileSync('ssh-keygen.exe', ['-q', '-t', 'ed25519', '-N', '', '-C', 'live-chat', '-f', identity], { windowsHide: true })
    while (!stop.signal.aborted) {
      const tunnel = openTunnel(relay.origin, identity)
      try {
        const deadline = Date.now() + 60_000
        let published
        let failures = 0
        while (!tunnel.exited() && !stop.signal.aborted) {
          const origin = tunnel.origin()
          if (!origin) {
            if (Date.now() > deadline) throw new Error('Aucune adresse reçue de Pinggy.')
            await delay(1000, undefined, { signal: stop.signal })
            continue
          }
          if (!await healthy(origin)) {
            if (++failures >= 4) throw new Error('Le tunnel ne répond plus.')
          } else {
            failures = 0
            if (origin !== published && origin === tunnel.origin() && !tunnel.exited()) {
              try {
                await publishDirectory(token, origin, relay.key)
                published = origin
                console.log('Salon public prêt · ' + origin)
              } catch (error) {
                if (!stop.signal.aborted) console.error('Publication à réessayer : ' + error.message)
              }
            }
          }
          // A free domain can rotate without the SSH process closing.
          for (let i = 0; i < (origin === published ? 20 : 6) &&
              !tunnel.exited() && origin === tunnel.origin(); i++) {
            await delay(1000, undefined, { signal: stop.signal })
          }
        }
      } catch (error) {
        if (!stop.signal.aborted) console.error(error.message)
      } finally {
        tunnel.child.kill()
      }
      if (!stop.signal.aborted) await delay(1000, undefined, { signal: stop.signal })
    }
  } finally {
    clearInterval(versionTimer)
    relay.close()
    rmSync(temp, { recursive: true, force: true })
  }
}

if (require.main === module) {
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop.abort())
  main().catch(error => {
    if (!stop.signal.aborted) {
      console.error(error.message)
      process.exitCode = 1
    }
  })
}

module.exports = { openTunnel }
