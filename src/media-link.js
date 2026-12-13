const { resolve4 } = require('node:dns/promises')
const https = require('node:https')
const { isIP } = require('node:net')
const { FORMATS, mediaType } = require('./protocol')

function mediaError(status, message) {
  return Object.assign(new Error(message), { status })
}

function mediaUrl(value) {
  let url
  try {
    if (typeof value !== 'string' || value.length > 3000) throw new Error()
    url = new URL(value.trim())
  } catch {
    throw mediaError(400, 'Colle un lien HTTPS valide vers un média.')
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      isIP(url.hostname.replace(/^\[|\]$/g, '')) || !url.hostname.includes('.') || url.hostname.endsWith('.')) {
    throw mediaError(400, 'Le lien doit utiliser un site HTTPS public.')
  }
  url.hash = ''
  if (url.href.length > 3000) throw mediaError(400, 'Le lien est trop long.')
  return url
}

function publicIPv4(address) {
  if (isIP(address) !== 4) return false
  const [a, b, c] = address.split('.').map(Number)
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b < 32) || (a === 192 && (
      b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99)
    )) || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113))
}

function get(url, ip, signal) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, {
      family: 4, agent: false, signal,
      lookup: (_name, options, done) => {
        if (options.all) done(null, [{ address: ip, family: 4 }])
        else done(null, ip, 4)
      },
      headers: {
        Accept: 'video/*, image/gif, image/png, image/jpeg, image/webp, audio/*, application/octet-stream',
        'User-Agent': 'Live-Chat (https://github.com/Chilyan8/Live-Chat; media link)'
      }
    }, resolve)
    request.setTimeout(20_000, () => request.destroy(new Error('Le téléchargement ne répond plus.')))
    request.on('error', reject)
  })
}

async function openMediaLink(value, { signal } = {}) {
  let url = mediaUrl(value)
  const deadline = AbortSignal.timeout(10 * 60_000)
  const transferSignal = signal ? AbortSignal.any([signal, deadline]) : deadline
  for (let attempt = 0; attempt < 5; attempt++) {
    const addresses = await resolve4(url.hostname).catch(() => [])
    if (!addresses.length || !addresses.every(publicIPv4)) {
      throw mediaError(400, 'Ce lien ne pointe pas vers un site public accessible.')
    }
    const response = await get(url, addresses[0], transferSignal)
    if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
      response.destroy()
      url = mediaUrl(new URL(response.headers.location, url).href)
      continue
    }
    const contentType = response.headers['content-type']?.split(';')[0].trim().toLowerCase()
    const type = !contentType || contentType === 'application/octet-stream' ? mediaType(url.pathname) : contentType
    if (response.statusCode !== 200 || !Object.hasOwn(FORMATS, type) ||
        (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity')) {
      response.destroy()
      throw mediaError(415, 'Ce lien ne donne pas accès à une image, une vidéo ou un son compatible.')
    }
    const size = response.headers['content-length'] === undefined ? undefined : Number(response.headers['content-length'])
    return { type, size, response }
  }
  throw mediaError(400, 'Le lien comporte trop de redirections.')
}

module.exports = { mediaUrl, publicIPv4, openMediaLink }
