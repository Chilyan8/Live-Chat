const MAX_FILE = 2_000_000_000
const PUBLIC_ROOM_FILE_LIMIT = 100_000_000
const CHUNK_SIZE = 4 * 1024 * 1024
const DIRECT_LIMIT = 64 * 1024 * 1024
const MAX_DISPLAY_SECONDS = 45
// Five queued events must fit into the 32-bit timer range.
const MAX_VIDEO_SECONDS = Math.floor(0x7fffffff / 5000) - 1
const TIKTOK_ID = /^\d{16,22}$/
const AVATAR_MAX_LENGTH = 3072
const POSITIONS = ['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br']
const FORMATS = {
  'video/mp4': ['video', ['mp4', 'm4v']],
  'video/webm': ['video', ['webm']],
  'image/gif': ['image', ['gif']],
  'image/png': ['image', ['png']],
  'image/jpeg': ['image', ['jpg', 'jpeg']],
  'image/webp': ['image', ['webp']],
  'audio/mpeg': ['audio', ['mp3']],
  'audio/wav': ['audio', ['wav']],
  'audio/ogg': ['audio', ['ogg', 'opus']],
  'audio/mp4': ['audio', ['m4a']]
}

function mediaType(name, formats = FORMATS) {
  const extension = name.toLowerCase().split('.').pop()
  return Object.keys(formats).find(type => formats[type][1].includes(extension))
}

function validMedia(type, data) {
  const prefix = data.toString('ascii', 0, 12)
  switch (type) {
    case 'video/mp4':
    case 'audio/mp4': return prefix.slice(4, 8) === 'ftyp'
    case 'video/webm': return data.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
    case 'image/gif': return /^GIF8[79]a/.test(prefix)
    case 'image/png': return data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    case 'image/jpeg': return data[0] === 255 && data[1] === 216 && data[2] === 255
    case 'image/webp': return prefix.startsWith('RIFF') && prefix.slice(8, 12) === 'WEBP'
    case 'audio/mpeg': return prefix.startsWith('ID3') || (data[0] === 255 && (data[1] & 224) === 224)
    case 'audio/wav': return prefix.startsWith('RIFF') && prefix.slice(8, 12) === 'WAVE'
    case 'audio/ogg': return prefix.startsWith('OggS')
    default: return false
  }
}

function normalizeProfile(profile) {
  const name = typeof profile?.name === 'string'
    ? Array.from(profile.name.normalize('NFC').replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, '').trim()).slice(0, 24).join('')
    : ''
  if (!name) return null
  let avatar = ''
  if (typeof profile.avatar === 'string' && profile.avatar.length <= AVATAR_MAX_LENGTH &&
      profile.avatar.startsWith('/9j/') && /^[A-Za-z0-9+/]+={0,2}$/.test(profile.avatar)) {
    const bytes = Buffer.from(profile.avatar, 'base64')
    if (bytes.toString('base64') === profile.avatar && bytes.at(-2) === 255 && bytes.at(-1) === 217) avatar = profile.avatar
  }
  return { name, avatar }
}

function videoSeconds(requested, duration) {
  const maximum = Math.max(.001, Math.min(MAX_VIDEO_SECONDS, Math.floor(duration * 1000 + 1e-7) / 1000))
  const value = Number(requested)
  return Number.isFinite(value) && value > 0
    ? Math.max(.001, Math.min(maximum, Math.round(value * 1000) / 1000))
    : maximum
}

function normalize(input) {
  const number = (value, fallback, min, max) => {
    if (value === undefined || value === null || value === '') return fallback
    const parsed = Number(value)
    if (!Number.isFinite(parsed)) return fallback
    return Math.max(min, Math.min(max, Math.round(parsed)))
  }
  const sender = normalizeProfile({ name: input.senderName, avatar: input.senderAvatar })
  const x = number(input.x, undefined, 0, 100)
  const y = number(input.y, undefined, 0, 100)
  return {
    text: typeof input.text === 'string' ? input.text.trim().slice(0, 240) : '',
    position: POSITIONS.includes(input.position) ? input.position : 'br',
    caption: input.caption === 'below' ? 'below' : 'center',
    size: number(input.size, 35, 12, 88),
    seconds: number(input.seconds, 7, 1, MAX_DISPLAY_SECONDS),
    volume: number(input.volume, 60, 0, 100),
    ...(x !== undefined && y !== undefined && { x, y }),
    ...(sender && { senderName: sender.name, senderAvatar: sender.avatar })
  }
}

function address(raw) {
  const url = new URL(String(raw).trim())
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if ((!local || url.protocol !== 'http:') && url.protocol !== 'https:') {
    throw new Error('Utilise une adresse HTTPS.')
  }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Indique uniquement l’adresse du salon.')
  }
  return url.origin
}

module.exports = { MAX_FILE, PUBLIC_ROOM_FILE_LIMIT, CHUNK_SIZE, DIRECT_LIMIT, MAX_DISPLAY_SECONDS, MAX_VIDEO_SECONDS, TIKTOK_ID, AVATAR_MAX_LENGTH, FORMATS, POSITIONS, normalize, normalizeProfile, videoSeconds, mediaType, validMedia, address }
