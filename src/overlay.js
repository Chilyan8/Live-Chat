const stage = document.getElementById('stage')
const pending = new Map()
const TIKTOK_ORIGIN = 'https://www.tiktok.com'
let active
let muted = false

function stop(show) {
  if (!pending.delete(show.event.id)) return
  clearTimeout(show.start)
  clearTimeout(show.stop)
  if (show.media) {
    show.media.removeAttribute('src')
    if (show.media instanceof HTMLMediaElement) {
      show.media.pause()
      show.media.load()
    }
  }
  show.card.remove()
  if (active !== show) return
  active = undefined
  window.shows.visible(false)
}

function begin(show) {
  const { event, media, card } = show
  if (Date.now() >= event.endsAt) return stop(show)
  if (active) stop(active)
  active = show
  stage.className = event.position
  if (!card.isConnected) stage.append(card)
  card.hidden = false
  if (event.kind !== 'audio' || event.text || event.senderName) window.shows.visible(true)
  if (event.kind === 'tiktok') playTikTok(show)
  if (media instanceof HTMLMediaElement) {
    const seek = () => {
      const elapsed = Math.max(0, Date.now() - event.startAt) / 1000
      if (elapsed > .25 && Number.isFinite(media.duration)) {
        media.currentTime = media.loop ? elapsed % media.duration : Math.min(elapsed, media.duration)
      }
    }
    if (media.readyState) seek()
    else media.addEventListener('loadedmetadata', seek, { once: true })
    media.play().catch(() => { if (pending.has(event.id)) window.shows.error() })
  }
}

function tellTikTok(show, type) {
  show.media.contentWindow?.postMessage({ type, 'x-tiktok-player': true }, TIKTOK_ORIGIN)
}

function playTikTok(show) {
  if (active !== show) return
  if (show.playerError !== undefined) return tiktokError(show, show.playerError)
  if (!show.ready) return
  tellTikTok(show, muted || show.event.volume === 0 ? 'mute' : 'unMute')
  tellTikTok(show, 'play')
}

function tiktokError(show, code) {
  if (show.failed) return
  show.failed = true
  show.media.remove()
  show.card.classList.remove('tiktok')
  show.content.querySelector('.center')?.classList.remove('center')
  const status = document.createElement('p')
  status.textContent = 'Lecture TikTok indisponible'
  show.content.prepend(status)
  window.shows.error(code === 2005 ? 'tiktok-limit' : 'tiktok-playback', show.event.tiktok)
}

window.addEventListener('message', message => {
  if (message.origin !== TIKTOK_ORIGIN || message.data?.['x-tiktok-player'] !== true) return
  const show = [...pending.values()].find(item =>
    item.event.kind === 'tiktok' && item.media.contentWindow === message.source
  )
  if (!show) return
  if (message.data.type === 'onPlayerReady') {
    show.ready = true
    playTikTok(show)
  } else if (message.data.type === 'onPlayerError') {
    const code = Number(message.data.value?.errorCode)
    if (code === 3002 && active === show && !show.retriedMuted) {
      show.retriedMuted = true
      tellTikTok(show, 'mute')
      tellTikTok(show, 'play')
    } else {
      show.playerError = code
      if (active === show) tiktokError(show, code)
    }
  }
})

function senderBadge(event) {
  const badge = document.createElement('div')
  badge.className = 'sender'
  const avatar = document.createElement('span')
  avatar.className = 'avatar'
  avatar.setAttribute('aria-hidden', 'true')
  if (event.senderAvatar) {
    const photo = document.createElement('img')
    photo.alt = ''
    photo.src = 'data:image/jpeg;base64,' + event.senderAvatar
    photo.addEventListener('error', () => { avatar.textContent = Array.from(event.senderName)[0].toLocaleUpperCase() })
    avatar.append(photo)
  } else avatar.textContent = Array.from(event.senderName)[0].toLocaleUpperCase()
  const name = document.createElement('strong')
  name.textContent = event.senderName
  badge.append(avatar, name)
  return badge
}

function schedule(event) {
  if (event.endsAt <= Date.now() || event.startAt > Date.now() + 240_000 ||
      event.endsAt - event.startAt > 45_000 ||
      event.endsAt <= event.startAt || pending.has(event.id) || pending.size >= 5) return
  const card = document.createElement('article')
  card.className = 'show'
  card.style.setProperty('--width', event.size + '%')
  card.style.setProperty('--width-scale', event.size / 100)
  if (event.senderName) card.append(senderBadge(event))
  const content = document.createElement('div')
  content.className = 'show-content'
  card.append(content)
  let media
  if (event.kind === 'tiktok') {
    if (!/^\d{16,22}$/.test(event.tiktok?.id)) return
    card.classList.add('tiktok')
    card.hidden = true
    media = document.createElement('iframe')
    media.title = 'Vidéo TikTok'
    media.allow = 'autoplay'
    media.sandbox = 'allow-scripts allow-same-origin'
    media.src = TIKTOK_ORIGIN + '/player/v1/' + event.tiktok.id + '?embed_from=oembed&controls=0&loop=1&rel=0'
    content.append(media)
  } else if (event.kind !== 'text') {
    media = document.createElement(event.kind === 'image' ? 'img' : event.kind)
    if (media instanceof HTMLMediaElement) {
      media.preload = event.fileSize > 64 * 1024 * 1024 ? 'metadata' : 'auto'
      media.loop = event.kind === 'video'
      media.volume = event.volume / 100
      media.muted = muted
    } else {
      media.alt = ''
    }
    media.addEventListener('error', () => { if (pending.has(event.id)) window.shows.error() })
    media.src = event.url
    content.append(media)
  }
  if (event.text) {
    const caption = document.createElement('p')
    caption.textContent = event.text
    if (event.caption === 'center' && ['video', 'image', 'tiktok'].includes(event.kind)) {
      caption.className = 'center'
    }
    content.append(caption)
  }
  const show = { event, card, content, media }
  pending.set(event.id, show)
  if (event.kind === 'tiktok') stage.append(card)
  show.start = setTimeout(() => begin(show), Math.max(0, event.startAt - Date.now()))
  show.stop = setTimeout(() => stop(show), event.endsAt - Date.now())
}

window.shows.show(schedule)
window.shows.clear(() => pending.forEach(stop))
window.shows.mute(value => {
  muted = value
  for (const { media } of pending.values()) {
    if (media instanceof HTMLMediaElement) media.muted = muted
  }
  if (active?.event.kind === 'tiktok' && active.ready) {
    tellTikTok(active, muted || active.event.volume === 0 ? 'mute' : 'unMute')
  }
})
