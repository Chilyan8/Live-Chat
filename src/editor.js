const $ = id => document.getElementById(id)
const clips = []
const audio = new Audio()
let soundtrack, media, visibleClip, busy, frameRequest
let selected = -1
let position = 0
let startedAt = 0
const maximumClips = 12
const maximumDuration = 180

const length = clip => clip.end - clip.start
const timeline = (index = clips.length) => Math.round(clips.slice(0, index).reduce((sum, clip) => sum + length(clip), 0) * 1000) / 1000
const time = value => {
  const tenths = Math.round(value * 10)
  return Math.floor(tenths / 600) + ':' + ((tenths % 600) / 10).toFixed(1).padStart(4, '0')
}
const valueOf = id => $(id).valueAsNumber
const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const round = value => Math.round(value * 100) / 100

function message(text, error = false) {
  $('status').textContent = text
  $('status').dataset.error = error
}

function caption() {
  const text = $('caption').value.trim().replace(/\s+/gu, ' ')
  const start = valueOf('caption-start') || 0
  const end = Number.isFinite(valueOf('caption-end')) ? valueOf('caption-end') : timeline()
  return text ? { text, start, end } : null
}

function sync(element, at, volume) {
  element.volume = volume / 100
  if (element.readyState && Math.abs(element.currentTime - at) > (startedAt ? .28 : .02)) {
    element.currentTime = Math.min(element.duration || at, at)
  }
  if (!startedAt) element.pause()
  else if (element.paused && (!element.ended || at + .1 < element.duration)) void element.play().catch(() => {})
}

function preview() {
  const active = clips.findIndex((_clip, index) => position < timeline(index + 1))
  const index = active < 0 ? clips.length - 1 : active
  const clip = clips[index]
  if (clip !== visibleClip) {
    if (media instanceof HTMLVideoElement) media.pause()
    visibleClip = clip
    $('preview').replaceChildren()
    if (clip) {
      media = document.createElement(clip.kind === 'video' ? 'video' : 'img')
      if (clip.kind === 'video') {
        media.preload = 'metadata'
        media.onloadedmetadata = preview
      } else media.alt = ''
      media.src = clip.url
      $('preview').append(media)
    } else media = null
  }
  $('empty').hidden = !!clip
  if (media instanceof HTMLVideoElement) sync(media, clip.start + position - timeline(index), clip.volume)
  const soundTime = soundtrack && position - valueOf('audio-offset') + valueOf('audio-start')
  if (soundtrack && position >= valueOf('audio-offset') && soundTime < soundtrack.duration) {
    sync(audio, soundTime, +$('audio-volume').value)
  } else audio.pause()
  const title = caption()
  $('preview-caption').hidden = !title || position < title.start || position > title.end
  $('preview-caption').textContent = title
    ? title.text.match(/.{1,28}(?:\s|$)|.{1,28}/gu).map(line => line.trim()).join('\n')
    : ''
  $('seek').value = position
  $('clock').textContent = time(position) + ' / ' + time(timeline())
  const local = position - timeline(selected)
  $('split').disabled = !!busy || selected < 0 || clips.length >= maximumClips ||
    local < .1 || local > length(clips[selected]) - .1
}

function pause() {
  startedAt = 0
  cancelAnimationFrame(frameRequest)
  $('play').textContent = 'Lire'
  preview()
}

function tick(now) {
  if (!startedAt) return
  position = Math.min(timeline(), (now - startedAt) / 1000)
  if (position >= timeline()) return pause()
  preview()
  frameRequest = requestAnimationFrame(tick)
}

function showBar(id, name, start, end) {
  const total = timeline()
  const bar = $(id)
  bar.hidden = !name || !total || end <= start || start >= total
  bar.textContent = name || ''
  bar.style.setProperty('--start', 100 * start / (total || 1) + '%')
  bar.style.setProperty('--span', 100 * Math.max(0, Math.min(end, total) - start) / (total || 1) + '%')
}

function draw() {
  const total = timeline()
  const clip = clips[selected]
  const locked = !!busy
  $('frame').dataset.aspect = $('aspect').value
  $('seek').max = total
  $('clip-name').textContent = clip?.name || 'Sélectionne un clip sur la timeline.'
  $('clip-fields').disabled = locked || !clip
  $('volume-field').hidden = clip?.kind !== 'video'
  if (clip) {
    $('clip-start').value = clip.start
    $('clip-end').value = clip.end
    $('clip-end').max = clip.duration || maximumDuration
    $('clip-volume').value = clip.volume
  }
  $('audio-fields').hidden = $('audio-name').hidden = $('remove-audio').hidden = !soundtrack
  $('audio-fields').disabled = locked
  $('audio-name').textContent = soundtrack?.name || ''
  $('audio-start').max = Math.max(0, (soundtrack?.duration || 0) - .1)
  $('audio-offset').max = Math.max(0, total - .1)
  for (const id of ['seek', 'play']) $(id).disabled = locked || !total
  for (const id of ['remove', 'left', 'right', 'duplicate']) $(id).disabled = locked || !clip
  $('left').disabled ||= selected < 1
  $('right').disabled ||= selected >= clips.length - 1
  $('duplicate').disabled ||= clips.length >= maximumClips
  $('import').disabled = locked || clips.length >= maximumClips
  for (const id of ['add-audio', 'remove-audio', 'aspect', 'caption', 'caption-start', 'caption-end']) $(id).disabled = locked
  $('export').disabled = locked || !total
  $('attach').disabled = locked || !total || total > 45
  $('attach').title = total > 45 ? 'Réduis le montage à 45 secondes pour le salon.' : ''
  $('progress').hidden = $('cancel').hidden = busy !== 'render'
  const list = clips.map((item, index) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = item.name
    button.title = item.name + ' · ' + time(length(item))
    button.disabled = locked
    button.setAttribute('aria-pressed', index === selected)
    button.style.setProperty('--clip-duration', length(item))
    button.onclick = () => {
      select(index)
      $('clips').children[index]?.focus()
    }
    return button
  })
  $('clips').replaceChildren(...list)
  const offset = valueOf('audio-offset') || 0
  showBar('audio-bar', soundtrack?.name, offset, offset + (soundtrack?.duration || 0) - (valueOf('audio-start') || 0))
  const title = caption()
  showBar('caption-bar', title?.text, title?.start || 0, title?.end || 0)
  position = clamp(position, 0, total)
  preview()
}

function select(index) {
  selected = index
  position = timeline(Math.max(0, selected))
  pause()
  draw()
}

async function operation(type, callback) {
  if (busy) return
  busy = type
  pause()
  message('')
  draw()
  try { await callback() } catch (error) { message(error.message || 'Action impossible.', true) }
  finally {
    busy = null
    draw()
  }
}

$('import').onclick = () => operation('import', async () => {
  const result = await window.editor.import('visual')
  if (result.error) throw new Error(result.error)
  if (!result.value) return
  const asset = result.value
  const end = Math.min(asset.duration || 5, maximumDuration - timeline())
  if (end < .1) throw new Error('Le montage peut durer jusqu’à trois minutes.')
  clips.push({ ...asset, start: 0, end, volume: 100 })
  select(clips.length - 1)
})
$('add-audio').onclick = () => operation('import', async () => {
  const result = await window.editor.import('audio')
  if (result.error) throw new Error(result.error)
  if (!result.value) return
  soundtrack = result.value
  audio.src = soundtrack.url
  audio.onloadedmetadata = preview
  $('audio-start').value = 0
  $('audio-offset').value = 0
})
$('remove-audio').onclick = () => {
  soundtrack = null
  audio.pause()
  audio.removeAttribute('src')
  audio.load()
  draw()
}
$('seek').oninput = () => { position = valueOf('seek'); pause() }
$('play').onclick = () => {
  if (startedAt) return pause()
  if (position >= timeline()) position = 0
  startedAt = performance.now() - position * 1000 || .001
  $('play').textContent = 'Pause'
  frameRequest = requestAnimationFrame(tick)
}
$('aspect').onchange = draw
for (const id of ['audio-start', 'audio-offset', 'audio-volume', 'caption', 'caption-start', 'caption-end']) {
  $(id).oninput = draw
}
for (const part of ['start', 'end']) {
  $('clip-' + part).onchange = () => {
    const clip = clips[selected]
    const input = valueOf('clip-' + part)
    if (!clip || !Number.isFinite(input)) return draw()
    const endLimit = Math.min(clip.duration || maximumDuration, maximumDuration - timeline() + length(clip) + clip.start)
    clip[part] = part === 'start'
      ? clamp(input, 0, round(clip.end - .1))
      : clamp(input, round(clip.start + .1), round(endLimit))
    select(selected)
  }
}
$('clip-volume').oninput = () => { clips[selected].volume = +$('clip-volume').value; preview() }
$('split').onclick = () => {
  const clip = clips[selected]
  const split = round(clip.start + position - timeline(selected))
  clips.splice(selected + 1, 0, { ...clip, start: split })
  clip.end = split
  select(selected + 1)
}
$('duplicate').onclick = () => {
  if (timeline() + length(clips[selected]) > maximumDuration) return message('Le montage peut durer jusqu’à trois minutes.', true)
  clips.splice(selected + 1, 0, { ...clips[selected] })
  select(selected + 1)
}
for (const [id, delta] of [['left', -1], ['right', 1]]) {
  $(id).onclick = () => {
    const target = selected + delta
    ;[clips[target], clips[selected]] = [clips[selected], clips[target]]
    select(target)
  }
}
$('remove').onclick = () => {
  clips.splice(selected, 1)
  select(Math.min(selected, clips.length - 1))
}

function render(mode) {
  void operation('render', async () => {
    message('Préparation du montage…')
    $('progress').value = 0
    const result = await window.editor.render({
      clips: clips.map(({ id, start, end, volume }) => ({ id, start, end, volume })),
      soundtrack: soundtrack && {
        id: soundtrack.id, start: valueOf('audio-start') || 0, offset: valueOf('audio-offset') || 0,
        volume: +$('audio-volume').value
      },
      caption: caption(), aspect: $('aspect').value
    }, mode)
    if (result.error) throw new Error(result.error)
    message(result.value ? (mode === 'attach' ? 'Montage chargé dans le formulaire d’envoi.' : 'MP4 exporté.') : '')
  })
}
$('export').onclick = () => render('save')
$('attach').onclick = () => render('attach')
$('cancel').onclick = () => window.editor.cancel()
window.editor.progress(value => {
  if (busy === 'render') {
    $('progress').value = value
    message('Export du montage… ' + value + ' %')
  }
})
draw()
