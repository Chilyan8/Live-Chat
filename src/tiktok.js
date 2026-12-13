const { mediaUrl } = require('./media-link')
const { TIKTOK_ID } = require('./protocol')

const TIKTOK_ORIGIN = 'https://www.tiktok.com'
const POST_HOSTS = new Set(['www.tiktok.com', 'tiktok.com', 'm.tiktok.com'])
const SHORT_HOSTS = new Set(['vm.tiktok.com', 'vt.tiktok.com'])

function unavailable(message) {
  return Object.assign(new Error(message), { status: 422 })
}

function videoId(url) {
  if (!POST_HOSTS.has(url.hostname)) return null
  const id = /^\/@[\w.-]+\/video\/(\d+)\/?$/.exec(url.pathname)?.[1]
  return id && TIKTOK_ID.test(id) ? id : null
}

function validTikTokPost(value, id) {
  if (typeof value !== 'string' || typeof id !== 'string' || !TIKTOK_ID.test(id)) return false
  const url = URL.parse(value)
  return !!url && value === TIKTOK_ORIGIN + url.pathname && videoId(url) === id
}

async function resolveTikTok(value, signal, request = fetch) {
  let url = mediaUrl(value)
  if (!POST_HOSTS.has(url.hostname) && !SHORT_HOSTS.has(url.hostname)) return null
  const timeout = AbortSignal.timeout(10_000)
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = videoId(url)
    if (id) {
      const post = new URL(url.pathname, TIKTOK_ORIGIN)
      const oembed = new URL('/oembed', TIKTOK_ORIGIN)
      oembed.searchParams.set('url', post.href)
      const response = await request(oembed, { redirect: 'error', signal: requestSignal })
      if (!response.ok) {
        await response.body?.cancel()
        throw unavailable('Cette vidéo TikTok n’est pas accessible dans le lecteur intégré.')
      }
      const data = await response.json()
      if (data.provider_name !== 'TikTok' || data.type !== 'video' ||
          (data.embed_product_id !== undefined && String(data.embed_product_id) !== id)) {
        throw unavailable('Ce lien ne correspond pas à une vidéo TikTok intégrable.')
      }
      return { id, url: post.href }
    }

    const short = SHORT_HOSTS.has(url.hostname) ? /^\/[\w-]+\/?$/ : /^\/t\/[\w-]+\/?$/
    if ((!POST_HOSTS.has(url.hostname) && !SHORT_HOSTS.has(url.hostname)) || !short.test(url.pathname)) {
      throw unavailable('Colle le lien de partage d’une vidéo TikTok.')
    }
    const response = await request(url, { redirect: 'manual', signal: requestSignal })
    await response.body?.cancel()
    const location = response.headers.get('location')
    if (!location || ![301, 302, 303, 307, 308].includes(response.status)) break
    url = mediaUrl(new URL(location, url).href)
  }
  throw unavailable('Impossible de retrouver la vidéo derrière ce lien TikTok.')
}

module.exports = { resolveTikTok, validTikTokPost }
