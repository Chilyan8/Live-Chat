const $ = id => document.getElementById(id)
const caption = createCaptionLayer()
const clips = []
const sounds = []
let library = []
let selected = -1
let selectedSound
let position = 0
let busy, media, visibleClip, frameRequest, startedAt, trimDrag, draggedAsset, editingCaption
const maximumClips = 12
const maximumSounds = 24
const maximumDuration = 180

const length = clip => clip.end - clip.start
const round = value => Math.round(value * 100) / 100
const timeline = (index = clips.length) => Math.round(clips.slice(0, index).reduce((sum, clip) => sum + length(clip), 0) * 1000) / 1000
const valueOf = id => $(id).valueAsNumber
const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const time = value => {
  const tenths = Math.round(value * 10)
  return Math.floor(tenths / 600) + ':' + ((tenths % 600) / 10).toFixed(1).padStart(4, '0')
}

function message(text, error = false) {
  $('status').textContent = text
  $('status').dataset.error = error
}

function activeClip() {
  const index = clips.findIndex((_clip, at) => position < timeline(at + 1))
  return index < 0 ? clips.length - 1 : index
}

function cutPoint() {
  if (selectedSound) {
    if (sounds.length >= maximumSounds) return null
    const at = round(selectedSound.start + position - selectedSound.offset)
    if (at - selectedSound.start < .099 || selectedSound.end - at < .099) return null
    return { sound: selectedSound, at }
  }
  const index = activeClip()
  const clip = clips[index]
  if (!clip || clips.length >= maximumClips) return null
  const at = round(clip.start + position - timeline(index))
  return round(at - clip.start) >= .1 && round(clip.end - at) >= .1 ? { index, at } : null
}

function sync(element, at, volume) {
  element.volume = volume / 100
  if (element.readyState && Math.abs(element.currentTime - at) > (startedAt ? .28 : .02)) {
    element.currentTime = Math.min(element.duration || at, at)
  }
  if (!startedAt) element.pause()
  else if (element.paused && (!element.ended || at + .1 < element.duration)) void element.play().catch(() => {})
}

async function loadMoviePreview(clip, player) {
  const status = document.createElement('p')
  status.className = 'media-status'
  status.textContent = 'Préparation de l’aperçu MOV…'
  $('preview').append(status)
  try {
    const result = await window.editor.moviePreview(clip.id)
    if (media !== player) return
    if (result.error) throw new Error(result.error)
    player.src = result.value
    status.remove()
  } catch {
    if (media === player) status.textContent = 'Impossible de préparer l’aperçu de cette vidéo MOV.'
  }
}

function preview() {
  const index = activeClip()
  const clip = clips[index]
  const total = timeline()
  if (clip !== visibleClip) {
    if (media instanceof HTMLVideoElement) media.pause()
    visibleClip = clip
    $('preview').replaceChildren()
    if (clip) {
      media = document.createElement(clip.kind === 'video' ? 'video' : 'img')
      if (clip.kind === 'video') {
        media.muted = true
        media.preload = 'metadata'
        media.onloadedmetadata = preview
      } else media.alt = ''
      media.onerror = () => message('Impossible de lire ce média. Vérifie que le fichier est toujours accessible.', true)
      $('preview').append(media)
      if (clip.type === 'video/quicktime') void loadMoviePreview(clip, media)
      else media.src = clip.url
    } else media = null
  }
  $('empty').hidden = !!clip
  if (media instanceof HTMLVideoElement) sync(media, clip.start + position - timeline(index), 0)
  for (const sound of sounds) {
    const at = sound.start + position - sound.offset
    if (sound.player.readyState && position >= sound.offset && at < sound.end) sync(sound.player, at, sound.volume)
    else sound.player.pause()
  }
  const title = caption.timing(total)
  const captionVisible = (title && position >= title.start && position < title.end) ||
    (editingCaption && !startedAt && !!$('caption').value.trim())
  caption.preview($('aspect').value, captionVisible, !busy && !startedAt)
  $('seek').value = position
  const playhead = 100 * position / (total || 1) + '%'
  $('clips').style.setProperty('--playhead', playhead)
  $('sound-lane').style.setProperty('--playhead', playhead)
  $('clock').textContent = time(position) + ' / ' + time(total)
  $('split').disabled = !!busy || !cutPoint()
}

function pause() {
  startedAt = null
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

function drawLibrary() {
  const text = $('media-search').value.toLocaleLowerCase().trim()
  const kind = $('media-kind').value
  $('import').disabled = !!busy
  const matches = library.filter(item => (kind === 'all' || item.kind === kind) && item.name.toLocaleLowerCase().includes(text))
  $('library-empty').hidden = matches.length > 0
  $('library-empty').textContent = library.length
    ? 'Aucun média ne correspond à la recherche.'
    : 'Importe plusieurs fichiers, puis glisse un média sur sa piste ou clique sur +.'
  $('library-items').replaceChildren(...matches.map(asset => {
    const item = document.createElement('div')
    item.className = 'library-item'
    item.setAttribute('role', 'listitem')
    item.draggable = !busy
    item.ondragstart = event => {
      draggedAsset = asset
      event.dataTransfer.setData('application/x-live-chat-media', asset.id)
      event.dataTransfer.effectAllowed = 'copy'
    }
    item.ondragend = () => { draggedAsset = null }
    const heading = document.createElement('div')
    heading.className = 'library-item-heading'
    const label = document.createElement('strong')
    label.textContent = label.title = asset.name
    const meta = document.createElement('small')
    const type = asset.type === 'image/gif' ? 'GIF' : { video: 'Vidéo', image: 'Image', audio: 'Son' }[asset.kind]
    meta.textContent = type + (asset.duration ? ' · ' + time(asset.duration) : '')
    heading.append(label, meta)
    const actions = document.createElement('div')
    actions.className = 'actions'
    const add = document.createElement('button')
    add.type = 'button'
    add.textContent = '+'
    add.setAttribute('aria-label', 'Ajouter ' + asset.name + ' au montage')
    add.disabled = !!busy
    add.onclick = () => addAsset(asset)
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.textContent = '×'
    remove.setAttribute('aria-label', 'Retirer ' + asset.name + ' de la bibliothèque')
    remove.disabled = !!busy
    remove.onclick = () => removeAsset(asset)
    actions.append(add, remove)
    item.append(heading, actions)
    return item
  }))
}

function showBar(bar, start, end, total) {
  bar.style.setProperty('--start', 100 * start / (total || 1) + '%')
  bar.style.setProperty('--span', 100 * (end - start) / (total || 1) + '%')
}

function drawTracks(total) {
  $('clips').replaceChildren(...clips.map((item, index) => {
    const group = document.createElement('div')
    group.className = 'clip'
    group.style.setProperty('--clip-duration', length(item))
    const button = document.createElement('button')
    button.className = 'clip-label'
    button.type = 'button'
    button.textContent = item.name
    button.title = item.name + ' · ' + time(length(item))
    button.disabled = !!busy
    button.setAttribute('aria-pressed', index === selected)
    button.onclick = event => {
      const rect = button.getBoundingClientRect()
      const fraction = event.detail ? clamp((event.clientX - rect.left) / rect.width, 0, 1) : .5
      select(index, round(timeline(index) + Math.min(length(item) - .01, fraction * length(item))))
      $('clips').children[index]?.querySelector('.clip-label').focus()
    }
    group.append(button)
    for (const part of ['start', 'end']) {
      const handle = document.createElement('button')
      const label = (part === 'start' ? 'Rogner le début de ' : 'Rogner la fin de ') + item.name
      handle.type = 'button'
      handle.className = 'trim'
      handle.dataset.part = part
      handle.setAttribute('aria-label', label)
      handle.title = label
      handle.disabled = !!busy
      handle.onpointerdown = event => {
        if (event.button !== 0) return
        event.preventDefault()
        trimDrag = {
          index, part, x: event.clientX, original: item[part], total, width: $('clips').clientWidth
        }
        $('clips').setPointerCapture(event.pointerId)
        select(index)
      }
      handle.onkeydown = event => {
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
        event.preventDefault()
        const step = event.shiftKey ? .5 : .1
        trim(index, part, item[part] + (event.key === 'ArrowLeft' ? -step : step))
        $('clips').children[index]?.querySelector('[data-part="' + part + '"]').focus()
      }
      group.append(handle)
    }
    return group
  }))
  const lane = $('sound-lane')
  lane.style.setProperty('--rows', Math.max(1, sounds.length))
  lane.replaceChildren(...sounds.map((sound, index) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'bar'
    button.textContent = sound.kind === 'video' ? 'Son · ' + sound.name : sound.name
    button.title = button.textContent + ' · ' + time(sound.offset)
    button.dataset.origin = sound.kind
    button.disabled = !!busy
    button.style.setProperty('--row', index)
    const start = Math.min(sound.offset, total * .95)
    const end = Math.min(total, Math.max(start + total * .05, sound.offset + length(sound)))
    showBar(button, start, total ? end : 1, total)
    button.setAttribute('aria-pressed', sound === selectedSound)
    button.onclick = event => {
      const rect = lane.getBoundingClientRect()
      const end = Math.min(total, sound.offset + length(sound))
      const at = event.detail ? (event.clientX - rect.left) / lane.clientWidth * total : (position > sound.offset && position < end ? position : (sound.offset + end) / 2)
      selectSound(sound, clamp(at, Math.min(sound.offset, total), end))
    }
    return button
  }))
  const title = caption.timing(total)
  const titleBar = $('caption-bar')
  titleBar.hidden = !title
  if (title) {
    titleBar.textContent = title.text
    showBar(titleBar, title.start, title.end, total)
  }
}

function draw() {
  const clip = clips[selected]
  const total = timeline()
  const locked = !!busy
  $('frame').dataset.aspect = $('aspect').value
  $('seek').max = total
  $('clip-name').textContent = clip?.name || 'Sélectionne un clip sur la timeline.'
  $('clip-fields').disabled = locked || !clip
  if (clip) {
    $('clip-start').value = clip.start
    $('clip-end').value = clip.end
    $('clip-end').max = clip.duration || maximumDuration
  }
  $('audio-fields').hidden = $('remove-audio').hidden = !selectedSound
  $('audio-fields').disabled = $('remove-audio').disabled = locked
  $('audio-name').textContent = selectedSound?.name || 'Choisis un son sur la piste.'
  if (selectedSound) {
    $('audio-offset').value = selectedSound.offset
    $('audio-offset').max = Math.max(0, total - .01)
    $('audio-start').value = selectedSound.start
    $('audio-end').value = selectedSound.end
    $('audio-end').max = selectedSound.duration
    $('audio-volume').value = selectedSound.volume
  }
  for (const id of ['seek', 'play']) $(id).disabled = locked || !total
  for (const id of ['remove', 'left', 'right', 'duplicate']) $(id).disabled = locked || !clip
  $('remove').disabled = locked || !(clip || selectedSound)
  $('split').textContent = selectedSound ? 'Couper le son au curseur' : 'Couper au curseur'
  $('left').disabled ||= selected < 1
  $('right').disabled ||= selected >= clips.length - 1
  $('duplicate').disabled ||= clips.length >= maximumClips
  $('caption-fields').disabled = $('aspect').disabled = locked
  $('export').disabled = locked || !total
  $('attach').disabled = locked || !total
  $('progress').hidden = $('cancel').hidden = busy !== 'render'
  position = clamp(position, 0, total)
  drawTracks(total)
  preview()
}

function select(index, at = timeline(Math.max(0, index))) {
  selected = index
  selectedSound = null
  position = at
  editingCaption = false
  pause()
  draw()
}

function selectSound(sound, at = position) {
  selected = -1
  selectedSound = sound
  position = at
  editingCaption = false
  pause()
  draw()
  $('sound-lane').children[sounds.indexOf(sound)]?.focus()
}

function trim(index, part, value) {
  const clip = clips[index]
  if (!clip || !Number.isFinite(value)) return draw()
  const otherClips = round(timeline() - length(clip))
  const available = maximumDuration - otherClips
  if (part === 'start') {
    clip.start = clamp(round(value), Math.max(0, round(clip.end - available)), round(clip.end - .1))
  } else {
    clip.end = clamp(round(value), round(clip.start + .1), round(Math.min(clip.duration || maximumDuration, clip.start + available)))
  }
  const at = part === 'start' ? timeline(index) : round(timeline(index + 1) - .01)
  select(index, at)
}

function makeSound(asset, { offset, start = 0, end = asset.duration, volume = 75 } = {}) {
  const player = new Audio()
  player.preload = 'metadata'
  player.onloadedmetadata = preview
  const sound = { ...asset, player, offset, start, end, volume }
  const unavailable = () => {
    if (sounds.includes(sound)) message('Impossible de lire ce son. Vérifie que le fichier est toujours accessible.', true)
  }
  player.onerror = unavailable
  if (asset.kind === 'video') {
    void window.editor.audioPreview(asset.id).then(result => {
      if (!sounds.includes(sound)) return
      if (result.error) unavailable()
      else player.src = result.value
    }).catch(unavailable)
  } else player.src = asset.url
  return sound
}

function addAsset(asset, at, audioOnly = false) {
  if (busy) return
  message('')
  const withAudio = asset.kind === 'audio' || asset.hasAudio
  if (withAudio && sounds.length >= maximumSounds) return message('Limite de ' + maximumSounds + ' segments audio.', true)
  if (audioOnly || asset.kind === 'audio') {
    const offset = clamp(round(at ?? position), 0, Math.max(0, timeline() - .1))
    const sound = makeSound(asset, { offset, volume: asset.kind === 'video' ? 100 : 75 })
    sounds.push(sound)
    selectSound(sound, offset)
    return
  }
  const end = Math.min(asset.duration || 5, maximumDuration - timeline())
  if (end < .1 || clips.length >= maximumClips) return message('Limite du montage : 12 clips ou trois minutes.', true)
  const target = at === undefined ? -1 : clips.findIndex((clip, index) => at < timeline(index) + length(clip) / 2)
  const index = target < 0 ? clips.length : target
  clips.splice(index, 0, { ...asset, start: 0, end })
  if (asset.hasAudio) sounds.push(makeSound(asset, { offset: timeline(index), end, volume: 100 }))
  select(index)
}

async function operation(type, callback) {
  if (busy) return
  busy = type
  pause()
  message('')
  drawLibrary()
  draw()
  try { await callback() } catch (error) { message(error.message || 'Action impossible.', true) }
  finally {
    busy = null
    drawLibrary()
    draw()
  }
}

function removeAsset(asset) {
  if ([...clips, ...sounds].some(item => item.id === asset.id)) {
    return message('Retire ce média de la timeline avant de le retirer de la bibliothèque.', true)
  }
  void operation('library', async () => {
    const result = await window.editor.remove(asset.id)
    if (result.error) throw new Error(result.error)
    library = result.value
  })
}
$('media-search').oninput = drawLibrary
$('media-kind').onchange = drawLibrary
$('import').onclick = () => operation('library', async () => {
  message('Importation des médias…')
  const result = await window.editor.import()
  if (result.error) throw new Error(result.error)
  if (!result.value) return message('')
  const { items, imported, skipped } = result.value
  library = items
  message(imported + ' média(s) prêt(s).' + (skipped ? ' ' + skipped + ' fichier(s) ignoré(s) ou illisible(s).' : ''), !imported)
})

for (const [id, audio] of [['clips', false], ['sound-lane', true]]) {
  const lane = $(id)
  const accepts = event => !busy && draggedAsset &&
    (audio ? (draggedAsset.kind === 'audio' || draggedAsset.hasAudio) : draggedAsset.kind !== 'audio') &&
    event.dataTransfer.types.includes('application/x-live-chat-media')
  lane.ondragover = event => {
    if (!accepts(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    lane.dataset.drop = 'true'
  }
  lane.ondragleave = event => {
    if (!lane.contains(event.relatedTarget)) delete lane.dataset.drop
  }
  lane.ondrop = event => {
    delete lane.dataset.drop
    if (!accepts(event)) return
    event.preventDefault()
    const rect = lane.getBoundingClientRect()
    addAsset(draggedAsset, clamp((event.clientX - rect.left) / lane.clientWidth, 0, 1) * timeline(), audio)
    draggedAsset = null
  }
}
$('clips').onpointermove = event => {
  if (!trimDrag) return
  const { index, part, x, original, total, width } = trimDrag
  trim(index, part, original + (event.clientX - x) * total / width)
}
$('clips').onlostpointercapture = () => { trimDrag = null }

function removeSelectedSound() {
  const index = sounds.indexOf(selectedSound)
  if (index < 0) return
  selectedSound.player.pause()
  selectedSound.player.removeAttribute('src')
  selectedSound.player.load()
  sounds.splice(index, 1)
  selectSound(sounds[Math.min(index, sounds.length - 1)])
}
$('remove-audio').onclick = removeSelectedSound
for (const [input, property] of [['audio-offset', 'offset'], ['audio-start', 'start'], ['audio-end', 'end']]) {
  $(input).onchange = () => {
    const sound = selectedSound
    const value = valueOf(input)
    if (!sound || !Number.isFinite(value)) return draw()
    if (property === 'offset') sound.offset = clamp(value, 0, Math.max(0, timeline() - .01))
    if (property === 'start') sound.start = clamp(value, 0, round(sound.end - .1))
    if (property === 'end') sound.end = clamp(value, round(sound.start + .1), sound.duration)
    draw()
  }
}
$('audio-volume').oninput = () => { selectedSound.volume = +$('audio-volume').value; preview() }
$('seek').oninput = () => {
  position = valueOf('seek')
  if (selectedSound) pause()
  else select(activeClip(), position)
}
$('play').onclick = () => {
  if (startedAt) return pause()
  if (position >= timeline()) position = 0
  editingCaption = false
  startedAt = performance.now() - position * 1000 || .001
  $('play').textContent = 'Pause'
  frameRequest = requestAnimationFrame(tick)
}
$('aspect').onchange = draw
$('caption-fields').onfocusin = () => {
  editingCaption = true
  if (!startedAt) preview()
}
$('caption-fields').oninput = () => {
  editingCaption = true
  drawTracks(timeline())
  preview()
}
for (const part of ['start', 'end']) {
  $('clip-' + part).onchange = () => trim(selected, part, valueOf('clip-' + part))
}
$('split').onclick = () => {
  const cut = cutPoint()
  if (!cut || busy) return
  if (cut.sound) {
    const sound = cut.sound
    const offset = Math.round((sound.offset + cut.at - sound.start) * 1000) / 1000
    const next = makeSound(sound, { start: cut.at, end: sound.end, offset, volume: sound.volume })
    sounds.splice(sounds.indexOf(sound) + 1, 0, next)
    sound.end = cut.at
    return selectSound(next, offset)
  }
  const clip = clips[cut.index]
  clips.splice(cut.index + 1, 0, { ...clip, start: cut.at })
  clip.end = cut.at
  select(cut.index + 1)
}
$('duplicate').onclick = () => {
  if (timeline() + length(clips[selected]) > maximumDuration) return message('Le montage peut durer jusqu’à trois minutes.', true)
  clips.splice(selected + 1, 0, { ...clips[selected] })
  select(selected + 1)
}
for (const [id, delta] of [['left', -1], ['right', 1]]) {
  $(id).onclick = () => {
    const target = selected + delta
    const clip = clips[selected]
    clips[selected] = clips[target]
    clips[target] = clip
    select(target)
  }
}
$('remove').onclick = () => {
  if (selectedSound) return removeSelectedSound()
  clips.splice(selected, 1)
  select(Math.min(selected, clips.length - 1))
}
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey ||
      event.target.closest('input:not([type="range"]), textarea, select, [contenteditable]')) return
  if (event.key.toLowerCase() === 'c' && !$('split').disabled) {
    event.preventDefault()
    $('split').click()
  }
  if (event.key === 'Delete' && !$('remove').disabled) {
    event.preventDefault()
    $('remove').click()
  }
})

function render(mode) {
  void operation('render', async () => {
    message('Préparation du montage…')
    $('progress').value = 0
    const total = timeline()
    const result = await window.editor.render({
      clips: clips.map(({ id, start, end }) => ({ id, start, end })),
      sounds: sounds.filter(sound => sound.offset < total).map(({ id, start, end, offset, volume }) => ({ id, start, end, offset, volume })),
      caption: caption.export($('aspect').value, total), aspect: $('aspect').value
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
void operation('library', async () => {
  const result = await window.editor.library()
  if (result.error) throw new Error(result.error)
  library = result.value
})
