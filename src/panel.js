const $ = id => document.getElementById(id)
let state = {}
let position = 'br'
let sending = false
let starting = false
let attached = false
let draftAvatar = ''

const fileHint = () => 'Image, GIF, vidéo ou son · ' + (state.publicMode ? '100 Mo max.' : '2 Go max.')

function showUpdate(update) {
  $('chat-panel').hidden = !!update
  $('connection').hidden = !!update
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
  for (const id of ['remove', 'soundtrack-add', 'soundtrack-remove']) $(id).disabled = sending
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

function showAttachment(item) {
  attached = !!item
  if (item) {
    const unit = item.size >= 1e9 ? 'gigabyte' : 'megabyte'
    const size = new Intl.NumberFormat('fr-FR', { style: 'unit', unit, maximumFractionDigits: 2 })
      .format(item.size / (unit === 'gigabyte' ? 1e9 : 1e6))
    $('file-name').textContent = item.name + ' · ' + size
    $('media-link').value = ''
    if (item.seconds) $('seconds').value = item.seconds
  } else $('file-name').textContent = fileHint()
  $('media-link').disabled = attached
  $('remove').hidden = !attached
  $('soundtrack').hidden = item?.kind !== 'image'
  showSoundtrack('')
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
$('media-link').oninput = () => refresh()
$('caption-text').oninput = () => { $('length').textContent = $('caption-text').value.length + ' / 240' }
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
  const link = $('media-link').value.trim()
  notice(link ? 'Récupération du média…' : 'Envoi en cours…')
  const result = await call('broadcast', {
    text: $('caption-text').value, link, position, caption: $('caption').value,
    seconds: $('seconds').value, size: $('size').value, volume: $('volume').value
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
void call('state').then(result => { if (result?.value) refresh(result.value) })
