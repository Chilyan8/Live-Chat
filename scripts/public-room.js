const { spawn, execFileSync } = require('node:child_process')
const path = require('node:path')
const { Resolver } = require('node:dns/promises')
const { setTimeout: delay } = require('node:timers/promises')
const { startRelay } = require('../src/relay')
const { REPOSITORY, DIRECTORY_BRANCH, DIRECTORY_FILE, publicRoomEntry } = require('../src/public-room')
const { AUTOMATIC_UPDATE_VERSION, checkForUpdate, compareVersions } = require('../src/updates')

const root = path.resolve(__dirname, '..')
const stop = new AbortController()
const resolver = new Resolver({ timeout: 2000, tries: 1 })
const api = 'https://api.github.com/repos/' + REPOSITORY
const directoryRoute = '/contents/' + DIRECTORY_FILE

function credential() {
  const raw = execFileSync('git', ['credential', 'fill'], {
    cwd: root, encoding: 'utf8',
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

function openTunnel(origin) {
  const child = spawn(path.join(root, 'vendor', 'cloudflared.exe'),
    ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', origin],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  let publicOrigin
  let exited = false
  const scan = chunk => {
    if (publicOrigin) return
    output = (output + chunk.toString()).slice(-8192)
    publicOrigin = output.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com\b/)?.[0]
  }
  child.stdout.on('data', scan)
  child.stderr.on('data', scan)
  child.once('error', () => { exited = true })
  child.once('exit', () => { exited = true })
  return { child, origin: () => publicOrigin, exited: () => exited }
}

async function healthy(origin, waitForDns) {
  try {
    if (waitForDns) await resolver.resolve4(new URL(origin).hostname)
    const response = await fetch(origin + '/health', {
      signal: AbortSignal.any([stop.signal, AbortSignal.timeout(2500)])
    })
    return response.ok && (await response.json()).ok === true
  } catch {
    return false
  }
}

async function main() {
  if (process.platform !== 'win32') throw new Error('Ce lanceur utilise cloudflared.exe sur Windows.')
  const token = credential()
  let minimum = null
  const checkVersion = async () => {
    const release = await checkForUpdate('0.0.0').catch(() => null)
    if (release && compareVersions(release.version, AUTOMATIC_UPDATE_VERSION) >= 0 &&
        (!minimum || compareVersions(release.version, minimum) === 1)) {
      minimum = release.version
      console.log('Version minimale du salon public · ' + minimum)
    }
  }
  await checkVersion()
  const relay = await startRelay({ publicRoom: true, port: 37121, minimumVersion: () => minimum })
  const versionTimer = setInterval(checkVersion, 3 * 60_000)
  try {
    while (!stop.signal.aborted) {
      const tunnel = openTunnel(relay.origin)
      try {
        const until = Date.now() + 55_000
        let origin
        while (!tunnel.exited() && Date.now() < until) {
          const candidate = tunnel.origin()
          if (candidate && await healthy(candidate, true)) {
            origin = candidate
            break
          }
          await delay(1200, undefined, { signal: stop.signal })
        }
        if (!origin) throw new Error('Le tunnel n’est pas devenu accessible.')
        await publishDirectory(token, origin, relay.key)
        console.log('Salon public prêt · ' + origin)
        let failures = 0
        while (!tunnel.exited() && failures < 3) {
          await delay(20_000, undefined, { signal: stop.signal })
          failures = await healthy(origin, false) ? 0 : failures + 1
        }
      } catch (error) {
        if (!stop.signal.aborted) console.error(error.message)
      } finally {
        tunnel.child.kill()
      }
      if (!stop.signal.aborted) await delay(4000, undefined, { signal: stop.signal })
    }
  } finally {
    clearInterval(versionTimer)
    relay.close()
  }
}

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop.abort())
main().catch(error => {
  if (!stop.signal.aborted) {
    console.error(error.message)
    process.exitCode = 1
  }
})
