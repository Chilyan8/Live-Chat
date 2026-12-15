const REPOSITORY = 'Chilyan8/Live-Chat'
const DIRECTORY_BRANCH = 'salon-public'
const DIRECTORY_FILE = 'room.json'
const DIRECTORY_URL = 'https://raw.githubusercontent.com/' + REPOSITORY + '/refs/heads/' + DIRECTORY_BRANCH + '/' + DIRECTORY_FILE
const DIRECTORY_API = 'https://api.github.com/repos/' + REPOSITORY + '/contents/' + DIRECTORY_FILE + '?ref=' + DIRECTORY_BRANCH
let lastApiLookup = 0
let retryLookup = false

function validPublicOrigin(origin) {
  return typeof origin === 'string' && /^https:\/\/[a-z0-9-]{1,63}\.run\.pinggy-free\.link$/.test(origin)
}

function publicRoomEntry(data) {
  if (data?.version !== 1 || !validPublicOrigin(data.origin) ||
      typeof data.key !== 'string' || !/^[a-zA-Z0-9_-]{32}$/.test(data.key)) {
    throw new Error('Le salon public est indisponible.')
  }
  return { origin: data.origin, key: data.key }
}

async function fetchEntry(url, signal, accept) {
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
    redirect: 'error',
    headers: { Accept: accept, 'Cache-Control': 'no-cache' }
  })
  if (!response.ok) throw new Error('Le salon public est indisponible.')
  return publicRoomEntry(await response.json())
}

async function findPublicRoom(signal, previousOrigin) {
  // The raw file can still point to the expired tunnel for several minutes.
  if (!signal.aborted && Date.now() - lastApiLookup >= (retryLookup ? 10000 : 60000)) {
    lastApiLookup = Date.now()
    const fresh = await fetchEntry(DIRECTORY_API + '&t=' + Date.now(), signal, 'application/vnd.github.raw+json').catch(() => null)
    retryLookup = !retryLookup && !!fresh && fresh.origin === previousOrigin
    if (fresh) return fresh
  }
  const url = previousOrigin ? DIRECTORY_URL + '?retry=' + Math.floor(Date.now() / 15000) : DIRECTORY_URL
  const entry = await fetchEntry(url, signal, 'application/json').catch(() => null)
  if (entry) return entry
  throw new Error('Le salon public est indisponible.')
}

function installMediaHeaders(session) {
  session.webRequest.onBeforeSendHeaders({ urls: ['https://*.run.pinggy-free.link/media/*'] }, (details, callback) => {
    details.requestHeaders['X-Pinggy-No-Screen'] = '1'
    callback({ requestHeaders: details.requestHeaders })
  })
}

module.exports = { REPOSITORY, DIRECTORY_BRANCH, DIRECTORY_FILE, validPublicOrigin, publicRoomEntry, findPublicRoom, installMediaHeaders }
