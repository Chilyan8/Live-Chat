const stage = document.getElementById('stage')
const pending = new Map()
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
  stage.replaceChildren(card)
  if (event.kind !== 'audio' || event.text) window.shows.visible(true)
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

function schedule(event) {
  if (event.endsAt <= Date.now() || event.startAt > Date.now() + 240_000 ||
      event.endsAt - event.startAt > 45_000 ||
      event.endsAt <= event.startAt || pending.has(event.id) || pending.size >= 5) return
  const card = document.createElement('article')
  card.className = 'show'
  card.style.setProperty('--width', event.size + '%')
  card.style.setProperty('--width-scale', event.size / 100)
  let media
  if (event.kind !== 'text') {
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
    card.append(media)
  }
  if (event.text) {
    const caption = document.createElement('p')
    caption.textContent = event.text
    if (event.caption === 'center' && (event.kind === 'video' || event.kind === 'image')) {
      caption.className = 'center'
    }
    card.append(caption)
  }
  const show = { event, card, media }
  pending.set(event.id, show)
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
})
