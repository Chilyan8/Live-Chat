const stage = document.getElementById('stage')
const pending = new Map()
const TIKTOK_ORIGIN = 'https://www.tiktok.com'
let active
let muted = false
let preferences = {}

function place(show) {
  const { event, card } = show
  const free = !preferences.game && Number.isFinite(event.x) && Number.isFinite(event.y)
  stage.className = preferences.game ? 'br' : free ? 'free' : event.position
  card.style.setProperty('--width', (preferences.game ? 15 : event.size) + '%')
  if (free) {
    card.style.setProperty('--x', event.x + '%')
    card.style.setProperty('--y', event.y + '%')
  }
}

function fitCaption(card) {
  const caption = card.querySelector('[data-caption]')
  if (!card.isConnected || card.hidden || !caption) return
  let scale = 1
  caption.style.removeProperty('--caption-scale')
  while (scale > .35 && caption.scrollHeight > caption.clientHeight + 1) {
    scale *= .84
    caption.style.setProperty('--caption-scale', scale)
  }
}

function stop(show) {
  if (!pending.delete(show.event.id)) return
  clearTimeout(show.start)
  clearTimeout(show.stop)
  clearTimeout(show.load)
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
  if (!pending.has(event.id) || active === show) return
  if (active?.event.startAt > event.startAt) return stop(show)
  if (show.waitForImage) {
    if (!media.complete || !media.naturalWidth) return
    clearTimeout(show.stop)
    show.stop = setTimeout(() => stop(show), event.endsAt - event.startAt)
  } else if (show.waitForVideo && !show.resumeVideo) {
    if (media.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return
    clearTimeout(show.stop)
    show.stop = setTimeout(() => stop(show), event.endsAt - event.startAt)
  } else if (Date.now() >= event.endsAt) return stop(show)
  // A slow download must never replace a newer message.
  for (const previous of pending.values()) {
    if ((previous.waitForImage || previous.waitForVideo) && previous.event.startAt < event.startAt) stop(previous)
  }
  if (active) stop(active)
  active = show
  place(show)
  if (!card.isConnected) stage.append(card)
  card.hidden = false
  fitCaption(card)
  if (event.kind !== 'audio' || event.text || event.senderName) window.shows.visible(true)
  if (event.kind === 'tiktok') playTikTok(show)
  if (media instanceof HTMLMediaElement) {
    if (event.kind === 'video' && media.ended) return stop(show)
    const seek = () => {
      const elapsed = Math.max(0, Date.now() - event.startAt) / 1000
      if (elapsed > .25 && Number.isFinite(media.duration)) {
        if (event.kind === 'video' && elapsed >= media.duration) stop(show)
        else media.currentTime = Math.min(elapsed, media.duration)
      }
    }
    if (!show.waitForVideo || show.resumeVideo) {
      if (media.readyState) seek()
      else media.addEventListener('loadedmetadata', seek, { once: true })
    }
    if (pending.has(event.id)) media.play().catch(() => { if (pending.has(event.id)) window.shows.error() })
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
  show.card.classList.remove('tiktok', 'visual')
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
  } else if (message.data.type === 'onStateChange' && message.data.value === 0 && active === show) {
    stop(show)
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
  const waitForImage = event.publicRoom && event.kind === 'image'
  const waitForVideo = event.kind === 'video'
  const resumeVideo = waitForVideo && event.catchUp && Date.now() > event.startAt + 250
  const deadline = waitForImage ? Math.max(event.endsAt, event.startAt + 20000)
    : waitForVideo && !resumeVideo ? event.startAt + 12000 : event.endsAt
  if (deadline <= Date.now() || event.endsAt - Date.now() > 0x7fffffff ||
      event.endsAt <= event.startAt || pending.has(event.id) || pending.size >= 5) return
  const card = document.createElement('article')
  card.className = 'show'
  card.style.setProperty('--width', event.size + '%')
  if (event.senderName) card.append(senderBadge(event))
  const content = document.createElement('div')
  content.className = 'show-content'
  card.append(content)
  let media
  if (event.kind === 'tiktok') {
    if (!/^\d{16,22}$/.test(event.tiktok?.id)) return
    card.classList.add('tiktok', 'visual')
    card.hidden = true
    media = document.createElement('iframe')
    media.title = 'Vidéo TikTok'
    media.allow = 'autoplay'
    media.sandbox = 'allow-scripts allow-same-origin'
    media.src = TIKTOK_ORIGIN + '/player/v1/' + event.tiktok.id + '?embed_from=oembed&controls=0&loop=0&rel=0'
    content.append(media)
  } else if (event.kind !== 'text') {
    media = document.createElement(event.kind === 'image' ? 'img' : event.kind)
    if (media instanceof HTMLMediaElement) {
      media.preload = 'auto'
      media.volume = event.volume / 100
      media.muted = muted
    } else {
      media.alt = ''
    }
    if (event.kind === 'video' || event.kind === 'image') {
      card.classList.add('visual')
      const fit = () => {
        const ratio = event.kind === 'video' ? media.videoWidth / media.videoHeight : media.naturalWidth / media.naturalHeight
        if (Number.isFinite(ratio) && ratio > 0) {
          card.style.setProperty('--aspect', ratio)
          fitCaption(card)
        }
      }
      if (event.kind === 'video') {
        media.addEventListener('loadedmetadata', fit)
        media.addEventListener('resize', fit)
        media.addEventListener('ended', () => { if (active?.media === media) stop(active) })
      } else media.addEventListener('load', fit)
    }
    media.addEventListener('error', () => {
      if (pending.has(event.id)) {
        window.shows.error()
        if (waitForVideo) stop(pending.get(event.id))
      }
    })
    if (!waitForVideo) media.src = event.url
    content.append(media)
  }
  if (event.text) {
    const caption = document.createElement('p')
    caption.textContent = event.text
    caption.dataset.caption = ''
    if (event.caption === 'center' && ['video', 'image', 'tiktok'].includes(event.kind)) {
      caption.classList.add('center')
    }
    content.append(caption)
  }
  const show = { event, card, content, media, waitForImage, waitForVideo, resumeVideo }
  pending.set(event.id, show)
  if (waitForImage) {
    media.addEventListener('load', () => {
      if (Date.now() >= event.startAt && active !== show) {
        clearTimeout(show.start)
        begin(show)
      }
    }, { once: true })
    media.addEventListener('error', () => stop(show), { once: true })
  }
  if (waitForVideo) {
    media.addEventListener('canplay', () => {
      if (Date.now() >= event.startAt) begin(show)
    }, { once: true })
    show.load = setTimeout(() => { media.src = event.url }, Math.max(0, event.startAt - Date.now() - 5000))
  }
  if (event.kind === 'tiktok') stage.append(card)
  show.start = setTimeout(() => begin(show), Math.max(0, event.startAt - Date.now()))
  show.stop = setTimeout(() => stop(show), deadline - Date.now())
}

window.shows.show(schedule)
window.addEventListener('resize', () => { if (active) fitCaption(active.card) })
window.shows.clear(() => pending.forEach(stop))
window.shows.stop(id => { if (pending.has(id)) stop(pending.get(id)) })
window.shows.settings(value => {
  preferences = value
  stage.style.setProperty('--hud', value.hud / 100)
  if (value.hideOwn) for (const show of pending.values()) if (show.event.own) stop(show)
  if (active) {
    place(active)
    fitCaption(active.card)
  }
})
window.shows.mute(value => {
  muted = value
  for (const { media } of pending.values()) {
    if (media instanceof HTMLMediaElement) media.muted = muted
  }
  if (active?.event.kind === 'tiktok' && active.ready) {
    tellTikTok(active, muted || active.event.volume === 0 ? 'mute' : 'unMute')
  }
})
