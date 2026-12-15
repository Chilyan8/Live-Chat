const REPOSITORY = 'Chilyan8/Live-Chat'
const DIRECTORY_BRANCH = 'salon-public'
const DIRECTORY_FILE = 'room.json'
const DIRECTORY_URL = 'https://raw.githubusercontent.com/' + REPOSITORY + '/refs/heads/' + DIRECTORY_BRANCH + '/' + DIRECTORY_FILE
const DIRECTORY_API = 'https://api.github.com/repos/' + REPOSITORY + '/contents/' + DIRECTORY_FILE + '?ref=' + DIRECTORY_BRANCH
let lastApiLookup = 0

function validPublicOrigin(origin) {
  return typeof origin === 'string' && /^https:\/\/[a-z0-9-]{1,63}\.(?:app\.)?lhr\.life$/.test(origin)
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
  const url = previousOrigin ? DIRECTORY_URL + '?retry=' + Math.floor(Date.now() / 15000) : DIRECTORY_URL
  const entry = await fetchEntry(url, signal, 'application/json').catch(() => null)
  if (entry && entry.origin !== previousOrigin) return entry
  if (!signal.aborted && Date.now() - lastApiLookup >= 60_000) {
    lastApiLookup = Date.now()
    const fresh = await fetchEntry(DIRECTORY_API, signal, 'application/vnd.github.raw+json').catch(() => null)
    if (fresh) return fresh
  }
  if (entry) return entry
  throw new Error('Le salon public est indisponible.')
}

module.exports = { REPOSITORY, DIRECTORY_BRANCH, DIRECTORY_FILE, validPublicOrigin, publicRoomEntry, findPublicRoom }
