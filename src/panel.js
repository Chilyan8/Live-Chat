const $ = id => document.getElementById(id)
let state = {}
let position = 'br'
let sending = false
let starting = false
let attached = false
let draftAvatar = ''
let videoMaximum
let attachmentDuration
let linkProbe
let linkVideo
let durationMode = 'standard'
let standardSeconds = '7'
let quickEditing = false
let rosterPinned = false
const tiktokOrigin = 'https://www.tiktok.com'

const fileHint = () => 'Image, GIF, vidéo ou son · ' + (state.publicMode ? '100 Mo max.' : '2 Go max.')

function showUpdate(update) {
  $('chat-panel').hidden = !!update
  $('connection-tools').hidden = !!update
  $('update-panel').hidden = !update
  if (!update) return
  const checking = update.phase === 'checking'
  const downloading = update.phase === 'downloading'
  const installing = update.phase === 'installing'
  $('update-title').textContent = checking ? 'Vérification des mises à jour' : 'Mise à jour obligatoire · ' + update.version
  $('update-detail').textContent = checking ? 'Connexion à GitHub…'
    : downloading ? 'Téléchargement · ' + update.progress + ' %'
      : installing ? 'Installation et redémarrage…' : update.error
  $('update-progress').hidden = !downloading
  if (downloading) $('update-progress').value = update.progress
  $('update-retry').hidden = update.phase !== 'failed'
}

function notice(text, error = false) {
  $('notice').textContent = text
  $('notice').dataset.error = error
}

function refresh(next = state) {
  state = next
  showUpdate(state.update)
  const connection = $('connection')
  connection.dataset.online = state.connected
  const online = state.count ? state.count + (state.count === 1 ? ' PC connecté' : ' PC connectés') : 'Connecté'
  connection.querySelector('span').textContent = state.connected ? online : state.origin || state.publicMode ? 'Connexion au salon…' : 'Hors ligne'
  $('join-public').disabled = !!state.hosting || !!state.publicMode
  $('join-public').textContent = state.publicMode ? 'Salon public' : 'Rejoindre le salon public'
  if (!state.publicMode) $('public-status').textContent = ''
  else if (state.connected) $('public-status').textContent = 'Envois visibles par toutes les personnes connectées.'
  else $('public-status').textContent = state.publicUnavailable ? 'Salon public indisponible. Reconnexion automatique…' : 'Recherche du salon public…'
  if (state.connected && $('notice').textContent === 'Connexion au salon…') notice('Salon rejoint.')
  $('host').hidden = !!state.publicAddress
  $('host').disabled = starting
  $('host').textContent = starting ? 'Ouverture…' : state.hosting ? 'Relancer le partage' : 'Créer un salon'
  $('stop-host').hidden = !state.hosting || starting
  $('invite').hidden = !state.publicAddress
  $('integrations').hidden = !state.hosting
  $('webhook').disabled = !state.publicAddress
  $('join-form').hidden = !!state.hosting
  $('leave').hidden = !state.origin && !state.publicMode
  if (!attached) $('file-name').textContent = fileHint()
  $('discord-stop').hidden = !state.discord
  $('mute').textContent = state.muted ? 'Rétablir le son' : 'Couper le son'
  $('pause').textContent = state.paused ? 'Reprendre' : 'Mettre en pause'
  $('mute').setAttribute('aria-pressed', !!state.muted)
  $('pause').setAttribute('aria-pressed', !!state.paused)
  $('send').disabled = !state.connected || sending
  $('file').disabled = sending || !!$('media-link').value.trim()
  $('media-link').disabled = sending || attached
  $('caption-text').readOnly = $('seconds').readOnly = sending
  for (const id of ['remove', 'soundtrack-add', 'soundtrack-remove']) $(id).disabled = sending
  refreshRoster()
  for (const button of $('quick-list').querySelectorAll('button')) {
    button.disabled = sending || quickEditing
  }
  $('quick-import').disabled = sending || quickEditing
}

async function call(action, ...args) {
  try {
    const result = await window.desktop.call(action, ...args)
    if (result.error) {
      notice(result.error, true)
      return null
    }
    return result
  } catch {
    notice('Action interrompue. Réessaie.', true)
    return null
  }
}

function showRoster(open) {
  $('roster-content').hidden = !open
  $('roster-toggle').setAttribute('aria-expanded', open)
}

function refreshRoster() {
  const names = state.connected && state.members ? state.members : []
  $('roster-list').replaceChildren(...names.map(name => {
    const item = document.createElement('li')
    item.textContent = name || 'Sans pseudo'
    return item
  }))
  $('roster-status').textContent = !state.connected ? 'Hors ligne'
    : state.members ? (names.length ? '' : 'Salon vide') : 'Liste indisponible sur ce relais.'
}

$('roster').onpointerenter = event => { if (event.pointerType === 'mouse') showRoster(true) }
$('roster').onpointerleave = () => { if (!rosterPinned) showRoster(false) }
$('roster-toggle').onclick = () => {
  rosterPinned = !rosterPinned
  showRoster(rosterPinned)
}
document.addEventListener('pointerdown', event => {
  if (!$('roster').contains(event.target)) {
    rosterPinned = false
    showRoster(false)
  }
})
$('roster').onkeydown = event => {
  if (event.key === 'Escape') {
    rosterPinned = false
    showRoster(false)
  }
}

function showQuickItems(items) {
  $('quick-empty').hidden = items.length > 0
  $('quick-list').replaceChildren(...items.map(item => {
    const row = document.createElement('li')
    const select = document.createElement('button')
    select.type = 'button'
    select.className = 'quiet quick-select'
    select.title = 'Préparer ' + item.name
    const name = document.createElement('span')
    name.textContent = item.name
    const kind = document.createElement('small')
    kind.textContent = item.kind === 'video' ? 'Vidéo · Préparer' : 'Son · Préparer'
    select.append(name, kind)
    select.onclick = async () => {
      if (sending || quickEditing) return
      quickEditing = true
      refresh()
      const result = await call('quick-select', item.id)
      quickEditing = false
      refresh()
      if (result?.value) {
        notice('Clip ajouté au formulaire.')
        $('compose-title').scrollIntoView({ block: 'nearest' })
        $('caption-text').focus({ preventScroll: true })
      }
    }
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'quiet'
    remove.textContent = '×'
    remove.setAttribute('aria-label', 'Retirer ' + item.name)
    remove.onclick = async () => {
      if (quickEditing || sending) return
      quickEditing = true
      refresh()
      const result = await call('quick-remove', item.id)
      quickEditing = false
      if (result?.value) showQuickItems(result.value)
      else refresh()
    }
    row.append(select, remove)
    return row
  }))
  refresh()
}

$('quick-import').onclick = async () => {
  if (quickEditing || sending) return
  quickEditing = true
  refresh()
  notice('Importation des clips…')
  const result = await call('quick-import')
  quickEditing = false
  if (result?.value) {
    const { items, added, skipped } = result.value
    showQuickItems(items)
    notice(added + ' importé(s)' + (skipped ? ' · ' + skipped + ' fichier(s) ignoré(s)' : ''), !added)
  } else {
    if (result) notice('')
    refresh()
  }
}

function previewProfile() {
  const image = $('profile-image')
  if (draftAvatar) image.src = 'data:image/jpeg;base64,' + draftAvatar
  else image.removeAttribute('src')
  image.hidden = !draftAvatar
  $('profile-initial').hidden = !!draftAvatar
  $('profile-initial').textContent = Array.from($('profile-name').value.trim())[0]?.toLocaleUpperCase() || '?'
  $('profile-remove').hidden = !draftAvatar
}

function showProfile(profile) {
  $('profile').hidden = false
  $('profile-name').value = profile?.name || ''
  draftAvatar = profile?.avatar || ''
  $('profile-display-name').textContent = profile?.name || ''
  $('profile-display-name').hidden = !profile
  $('profile-form').hidden = !!profile
  $('profile-edit').hidden = !profile
  previewProfile()
}

$('profile-edit').onclick = () => {
  $('profile-form').hidden = false
  $('profile-edit').hidden = true
  $('profile-status').textContent = ''
  $('profile-name').focus()
}
$('profile-name').oninput = previewProfile
$('profile-photo').onclick = async () => {
  $('profile-photo').disabled = true
  try {
    const result = await call('profile-photo')
    if (result?.value) {
      draftAvatar = result.value
      previewProfile()
    }
  } finally {
    $('profile-photo').disabled = false
  }
}
$('profile-remove').onclick = () => {
  draftAvatar = ''
  previewProfile()
}
$('profile-form').onsubmit = async event => {
  event.preventDefault()
  $('profile-save').disabled = true
  try {
    const result = await call('profile-save', { name: $('profile-name').value, avatar: draftAvatar })
    if (result?.value) {
      showProfile(result.value)
      $('profile-status').textContent = 'Profil enregistré.'
    }
  } finally {
    $('profile-save').disabled = false
  }
}
void call('profile-read').then(result => { if (result) showProfile(result.value) })

$('host').onclick = async () => {
  starting = true
  refresh()
  notice('Préparation du lien Internet…')
  const result = await call('host')
  starting = false
  refresh(result?.value || state)
  if (result?.value?.publicAddress) notice('Salon ouvert. Copie l’invitation pour tes amis.')
}
$('update-retry').onclick = () => call('update-retry')
$('update-quit').onclick = () => call('update-quit')
$('open-tiktok').onclick = () => call('open-tiktok')
$('stop-host').onclick = async () => {
  if (await call('stop-host')) notice('Salon fermé.')
}
$('join-public').onclick = () => call('join-public')
$('join-form').onsubmit = async event => {
  event.preventDefault()
  notice('Connexion au salon…')
  if (await call('join', $('join').value)) $('join').value = ''
}
$('leave').onclick = async () => {
  if (await call('disconnect')) notice('Salon quitté.')
}
$('invite').onclick = async () => {
  if (await call('copy-invite')) notice('Invitation copiée. Envoie-la uniquement aux personnes du salon.')
}
$('webhook').onclick = async () => {
  if (await call('copy-webhook')) notice('Adresse et clé du webhook copiées.')
}
$('mute').onclick = () => call('mute')
$('pause').onclick = () => call('pause')
function showSoundtrack(name) {
  $('soundtrack-name').textContent = name
  $('soundtrack-add').textContent = name ? 'Changer le son' : 'Ajouter un son'
  $('soundtrack-remove').hidden = !name
}

function currentLink() {
  const text = $('caption-text').value.trim()
  return $('media-link').value.trim() || (/^https:\/\/\S+$/i.test(text) ? text : '')
}

function playerDuration(id, signal) {
  return new Promise(resolve => {
    if (signal.aborted) return resolve(null)
    const frame = document.createElement('iframe')
    frame.className = 'duration-probe'
    frame.tabIndex = -1
    frame.setAttribute('aria-hidden', 'true')
    frame.sandbox = 'allow-scripts allow-same-origin'
    frame.allow = 'autoplay'
    const time = setTimeout(() => finish(null), 8000)
    function finish(duration) {
      clearTimeout(time)
      signal.removeEventListener('abort', abort)
      window.removeEventListener('message', onMessage)
      frame.remove()
      resolve(duration)
    }
    const abort = () => finish(null)
    function onMessage(message) {
      if (message.origin !== tiktokOrigin || message.source !== frame.contentWindow || message.data?.['x-tiktok-player'] !== true) return
      if (message.data.type === 'onPlayerReady') {
        frame.contentWindow.postMessage({ type: 'mute', 'x-tiktok-player': true }, tiktokOrigin)
        frame.contentWindow.postMessage({ type: 'play', 'x-tiktok-player': true }, tiktokOrigin)
      }
      const duration = message.data.value?.duration
      if (message.data.type === 'onCurrentTime' && Number.isFinite(duration) && duration > 0) finish(duration)
      else if (message.data.type === 'onPlayerError') finish(null)
    }
    signal.addEventListener('abort', abort, { once: true })
    window.addEventListener('message', onMessage)
    frame.src = tiktokOrigin + '/player/v1/' + id + '?controls=0&loop=0&rel=0&force_muted=1'
    document.body.append(frame)
  })
}

function updateLinkProbe() {
  const link = attached ? '' : currentLink()
  if (link === linkProbe?.link) return
  linkProbe?.controller.abort()
  linkVideo = null
  linkProbe = null
  const url = URL.canParse(link) && new URL(link)
  if (url && url.protocol === 'https:' && ['www.tiktok.com', 'tiktok.com', 'm.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'].includes(url.hostname)) {
    const controller = new AbortController()
    linkProbe = {
      link, controller,
      done: (async () => {
        await new Promise(resolve => setTimeout(resolve, 320))
        if (controller.signal.aborted) return
        const request = window.desktop.call('probe-tiktok', link).catch(() => null)
        const result = await request
        const id = result?.value?.id
        if (!/^\d{16,22}$/.test(id)) return
        const duration = await playerDuration(id, controller.signal)
        if (!duration || controller.signal.aborted) return
        linkVideo = { id, seconds: Math.max(.001, Math.floor(duration * 1000 + 1e-7) / 1000) }
        updateDuration()
      })()
    }
  }
}

function updateDuration(resetVideo = false) {
  const field = $('seconds')
  const hint = $('seconds-hint')
  const hasLink = currentLink()
  videoMaximum = attachmentDuration || linkVideo?.seconds
  const newMode = videoMaximum ? 'video' : !attached && hasLink ? 'link' : 'standard'
  if (durationMode === 'standard' && newMode !== 'standard') standardSeconds = field.value || '7'
  if (newMode !== durationMode || newMode === 'video' && (resetVideo || +field.max !== videoMaximum)) {
    const shortened = durationMode === 'link' && linkVideo && field.valueAsNumber > 0
    field.value = newMode === 'video'
      ? shortened ? Math.min(field.valueAsNumber, videoMaximum) : videoMaximum
      : newMode === 'link' ? '' : standardSeconds
  }
  durationMode = newMode
  field.min = newMode === 'standard' ? '1' : '0.001'
  field.step = newMode === 'standard' ? '1' : 'any'
  field.max = newMode === 'video' ? videoMaximum : newMode === 'link' ? '' : '45'
  field.required = newMode !== 'link'
  field.placeholder = newMode === 'link' ? 'Auto' : ''
  hint.hidden = newMode === 'standard'
  hint.textContent = newMode === 'video'
    ? 'Durée de la vidéo : ' + new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 }).format(videoMaximum) + ' s'
    : 'Vide = durée de la vidéo si disponible.'
}

function showAttachment(item) {
  attached = !!item
  attachmentDuration = item?.seconds
  if (item) {
    const unit = item.size >= 1e9 ? 'gigabyte' : 'megabyte'
    const size = new Intl.NumberFormat('fr-FR', { style: 'unit', unit, maximumFractionDigits: 2 })
      .format(item.size / (unit === 'gigabyte' ? 1e9 : 1e6))
    $('file-name').textContent = item.name + ' · ' + size
    $('media-link').value = ''
  } else $('file-name').textContent = fileHint()
  $('media-link').disabled = attached
  $('remove').hidden = !attached
  $('soundtrack').hidden = item?.kind !== 'image'
  showSoundtrack('')
  updateLinkProbe()
  updateDuration(true)
  refresh()
}
$('file').onclick = () => call('choose-file')
$('remove').onclick = () => call('remove-file')
$('open-editor').onclick = () => call('open-editor')
$('soundtrack-add').onclick = async () => {
  const result = await call('choose-soundtrack')
  if (result?.value) showSoundtrack(result.value)
}
$('soundtrack-remove').onclick = async () => {
  if (await call('remove-soundtrack')) showSoundtrack('')
}
$('media-link').oninput = () => {
  updateLinkProbe()
  updateDuration()
  refresh()
}
$('seconds').oninput = () => {
  if (videoMaximum && $('seconds').valueAsNumber > videoMaximum) $('seconds').value = videoMaximum
}
$('caption-text').oninput = () => {
  $('length').textContent = $('caption-text').value.length + ' / 240'
  updateLinkProbe()
  updateDuration()
}
for (const name of ['size', 'volume']) {
  $(name).oninput = () => { $(name + '-label').textContent = $(name).value + ' %' }
}
$('position').onclick = event => {
  const button = event.target.closest('button')
  if (!button) return
  position = button.dataset.position
  for (const option of $('position').children) option.setAttribute('aria-pressed', option === button)
}
$('compose').onsubmit = async event => {
  event.preventDefault()
  if (sending) return
  sending = true
  refresh()
  const probe = linkProbe
  const link = $('media-link').value.trim()
  notice(!attached && currentLink() ? 'Récupération du média…' : 'Envoi en cours…')
  await probe?.done
  const result = await call('broadcast', {
    text: $('caption-text').value, link, position, caption: $('caption').value,
    seconds: $('seconds').value, size: $('size').value, volume: $('volume').value,
    tiktokId: linkVideo?.id, tiktokDuration: linkVideo?.seconds
  })
  if (result) notice('Message ajouté à la file du salon.')
  sending = false
  refresh()
}
$('discord').onsubmit = async event => {
  event.preventDefault()
  $('discord-status').textContent = 'Connexion à Discord…'
  if (await call('discord-connect', {
    token: $('token').value, channel: $('channel').value.trim(), webhook: $('discord-webhook').value.trim()
  })) $('token').value = ''
  else $('discord-status').textContent = 'La connexion a échoué.'
}
$('discord-stop').onclick = async () => {
  if (await call('discord-disconnect')) $('discord-status').textContent = 'Discord déconnecté.'
}
window.desktop.on('room-state', refresh)
window.desktop.on('attachment', showAttachment)
window.desktop.on('mix-progress', value => {
  if (sending) notice('Préparation de l’image et du son… ' + value + ' %')
})
window.desktop.on('movie-progress', value => {
  if (sending) notice('Conversion de la vidéo MOV… ' + value + ' %')
})
window.desktop.on('notice', message => notice(message, true))
window.desktop.on('tiktok-fallback', available => { $('open-tiktok').hidden = !available })
window.desktop.on('discord-status', message => { $('discord-status').textContent = message })
window.desktop.on('upload-progress', progress => {
  if (sending) notice(progress === 100 ? 'Fichier transféré. Mise en file…' : 'Transfert du fichier… ' + progress + ' %')
})
void call('state').then(async result => {
  if (!result?.value) return
  refresh(result.value)
  const clips = await call('quick-list')
  if (clips?.value) showQuickItems(clips.value)
})
