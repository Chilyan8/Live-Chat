const $ = id => document.getElementById(id)
let state = {}
let position = 'br'
let sending = false
let starting = false
let attached = false
let draftAvatar = ''
let videoMaximum
let attachmentDuration
let durationMode = 'standard'
let standardSeconds = '7'
let quickEditing = false
let rosterPinned = false
let page = 'chat'
let quickItems = []
let quickFolders = []
let quickKind = ''
let quickFolder = ''
let editingClip
let freePlacement
let wallpaperOptions = ''
let wallpaperVisible = true
let wallpaperCovered = false
const pages = ['chat', 'rooms', 'settings', 'admin']
const anchors = { t: 0, m: 50, b: 100, l: 0, c: 50, r: 100 }
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

const fileHint = () => 'Image, GIF, vidéo ou son · ' + (state.publicMode ? '100 Mo max.' : '2 Go max.')

function showUpdate(update) {
  for (const id of pages) $(id + '-panel').hidden = !!update || page !== id
  $('pages').hidden = !!update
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

function motionReduced() {
  const mode = state.settings?.motion
  return mode === 'reduced' || (mode === 'system' && reducedMotion.matches)
}

function applyMotion() {
  document.documentElement.dataset.motion = motionReduced() ? 'reduced' : 'full'
  playWallpaper()
}

const useHD = new Set()
let playbackSample

function fallbackWallpaper() {
  const video = $('animated-wallpaper')
  const wallpaper = state.wallpaper
  if (!wallpaper?.hdUrl || video.getAttribute('src') !== wallpaper.url) return false
  useHD.add(wallpaper.selected)
  const time = video.currentTime
  video.src = wallpaper.hdUrl
  if (time > 0) video.currentTime = time
  playWallpaper()
  return true
}

function playWallpaper() {
  const video = $('animated-wallpaper')
  if (video.hidden || !wallpaperVisible || wallpaperCovered || document.hidden || motionReduced()) video.pause()
  else if (video.paused) {
    video.muted = true
    void video.play().catch(error => {
      if (error.name !== 'AbortError' && !fallbackWallpaper()) {
        $('wallpaper-status').textContent = 'Lecture impossible. Essaie un autre fond.'
      }
    })
  }
}

function refreshWallpaper(theme) {
  const anime = theme === 'anime'
  $('wallpaper-settings').hidden = !anime
  const video = $('animated-wallpaper')
  const wallpaper = state.wallpaper
  const source = anime && !state.update && wallpaper
    ? useHD.has(wallpaper.selected) && wallpaper.hdUrl || wallpaper.url
    : null
  if (source !== video.getAttribute('src')) {
    if (source) video.src = source
    else {
      video.removeAttribute('src')
      video.load()
    }
  }
  video.hidden = !source
  if (!anime || !state.wallpaper) return
  const select = $('wallpaper-choice')
  const options = JSON.stringify(state.wallpaper.choices)
  if (options !== wallpaperOptions) {
    select.replaceChildren(...state.wallpaper.choices.map(([id, name]) => new Option(name, id)))
    wallpaperOptions = options
  }
  select.value = state.wallpaper.selected
  playWallpaper()
}

function refresh(next = state) {
  state = next
  $('app-version').textContent = state.version ? 'Version ' + state.version : ''
  $('app-version').hidden = !state.version
  if (page === 'admin' && !state.admin) page = 'chat'
  showUpdate(state.update)
  $('open-admin').hidden = !state.admin
  for (const id of pages) $('open-' + id).setAttribute('aria-pressed', id === page)
  const preferences = state.settings || {}
  const theme = preferences.theme || 'glass'
  document.documentElement.dataset.theme = theme
  $('theme').value = theme
  $('motion').value = preferences.motion || 'full'
  document.documentElement.dataset.motion = motionReduced() ? 'reduced' : 'full'
  refreshWallpaper(theme)
  $('hud').value = preferences.hud || 100
  $('hud-size').value = $('hud').value + ' %'
  document.documentElement.style.setProperty('--interface-scale', Number($('hud').value) / 100)
  $('hide-own').checked = !!preferences.hideOwn
  $('game-mode').checked = !!preferences.game
  $('silent-send').checked = !!preferences.silentSend
  $('stop-show').hidden = !state.lastShow
  $('stop-show').disabled = !state.connected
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
  $('joining-unavailable').hidden = !state.hosting
  $('leave').hidden = !!state.hosting || (!state.origin && !state.publicMode)
  if (!attached) $('file-name').textContent = fileHint()
  $('discord-stop').hidden = !state.discord
  $('mute').textContent = state.muted ? 'Rétablir le son chez moi' : 'Tout couper chez moi'
  $('pause').textContent = state.paused ? 'Reprendre' : 'Mettre en pause'
  $('mute').setAttribute('aria-pressed', !!state.muted)
  $('pause').setAttribute('aria-pressed', !!state.paused)
  $('send').disabled = !state.connected || state.sendBlocked || sending
  $('send-uhd').disabled = sending
  $('send').title = state.sendBlocked ? 'Envois bloqués par un admin' : ''
  const sanction = $('sanction-dialog')
  if (!state.sendBlocked && sanction.open && sanction.dataset.kind === 'mute') sanction.close()
  $('file').disabled = sending
  $('caption-text').readOnly = $('seconds').readOnly = sending
  for (const id of ['remove', 'soundtrack-add', 'soundtrack-remove']) $(id).disabled = sending
  refreshRoster()
  for (const button of $('quick-list').querySelectorAll('button')) {
    button.disabled = sending || quickEditing
  }
  $('quick-import').disabled = sending || quickEditing
  $('quick-folder-form').querySelector('[type="submit"]').disabled = quickEditing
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

function showQuickFolders() {
  const folders = [...new Set([...quickFolders, ...quickItems.map(item => item.folder).filter(Boolean)])]
    .sort((a, b) => a.localeCompare(b, 'fr'))
  if (quickFolder && !folders.includes(quickFolder)) quickFolder = ''
  $('quick-folders').replaceChildren(...['', ...folders].map(folder => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'quiet'
    button.dataset.folder = folder
    button.textContent = folder || 'Tous les dossiers'
    button.onclick = () => {
      quickFolder = folder
      showQuickItems()
    }
    return button
  }))
  $('clip-folder-options').replaceChildren(...folders.map(folder => new Option(folder, folder)))
}

function animateClipSelection(source, title) {
  if (motionReduced() || page !== 'chat') return
  const from = source.getBoundingClientRect()
  const to = $('virtual-screen').getBoundingClientRect()
  if (!from.width || !to.width || from.bottom <= 0 || from.top >= innerHeight ||
      to.bottom <= 0 || to.top >= innerHeight) return

  document.querySelector('.clip-transfer')?.remove()
  const zoom = Number(getComputedStyle(document.documentElement).zoom) || 1
  const width = Math.min(from.width / zoom, 190)
  const endX = to.left + (to.width - width * zoom) / 2
  const endY = Math.min(to.top + to.height / 2, innerHeight - 22)
  const chip = document.createElement('span')
  chip.className = 'clip-transfer'
  chip.setAttribute('aria-hidden', 'true')
  chip.textContent = title
  chip.style.left = from.left / zoom + 'px'
  chip.style.top = (from.top + 6) / zoom + 'px'
  chip.style.width = width + 'px'
  document.body.append(chip)
  const remove = () => chip.remove()
  chip.animate([
    { opacity: 0, transform: 'translateY(3px) scale(.97)' },
    { opacity: 1, transform: 'translateY(-3px) scale(1)', offset: .19 },
    { opacity: 0, transform: `translate(${(endX - from.left) / zoom}px, ${(endY - from.top - 6) / zoom}px) scale(.85)` }
  ], { duration: 390, easing: 'cubic-bezier(.22, 1, .36, 1)' }).finished.then(remove, remove)
}

function showQuickItems(items) {
  if (items) {
    quickItems = items
    showQuickFolders()
  }
  for (const button of $('quick-folders').children) button.setAttribute('aria-pressed', button.dataset.folder === quickFolder)
  for (const button of $('quick-types').children) button.setAttribute('aria-pressed', button.dataset.kind === quickKind)
  const query = $('quick-search').value.trim().toLocaleLowerCase()
  const visible = quickItems.filter(item => (!quickFolder || item.folder === quickFolder) &&
    (!quickKind || item.kind === quickKind) &&
    [item.label, item.name].some(value => value?.toLocaleLowerCase().includes(query)))
  $('quick-empty').hidden = visible.length > 0
  $('quick-empty').textContent = query || quickKind ? 'Aucun clip trouvé.'
    : quickFolder ? 'Ce dossier est vide. Tu peux y importer des clips.'
      : 'Importe des vidéos ou des sons pour préparer des envois.'
  $('quick-list').replaceChildren(...visible.map((item, index) => {
    const row = document.createElement('li')
    if (index < 7) row.style.setProperty('--clip-delay', index * 36 + 'ms')
    const select = document.createElement('button')
    select.type = 'button'
    select.className = 'quiet quick-select'
    const title = item.label || item.name
    select.title = 'Préparer ' + title
    const name = document.createElement('span')
    name.textContent = title
    const details = document.createElement('small')
    const extension = item.name.match(/\.[^.]+$/)?.[0].toLocaleLowerCase()
    details.textContent = [extension, item.shortcut].filter(Boolean).join(' · ')
    select.append(name, details)
    select.onclick = async () => {
      if (sending || quickEditing) return
      quickEditing = true
      refresh()
      const result = await call('quick-select', item.id)
      quickEditing = false
      refresh()
      if (result?.value) {
        notice('Clip ajouté au formulaire.')
        if (page === 'chat') $('caption-text').focus()
        animateClipSelection(select, title)
      }
    }
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'quiet'
    remove.textContent = '×'
    remove.setAttribute('aria-label', 'Retirer ' + title)
    remove.onclick = async () => {
      if (quickEditing || sending) return
      quickEditing = true
      refresh()
      const result = await call('quick-remove', item.id)
      quickEditing = false
      if (result?.value) showQuickItems(result.value)
      else refresh()
    }
    const edit = document.createElement('button')
    edit.type = 'button'
    edit.className = 'quiet icon-button'
    edit.title = 'Modifier ' + title
    edit.setAttribute('aria-label', edit.title)
    edit.append($('quick-edit-icon').content.cloneNode(true))
    edit.onclick = () => {
      editingClip = item.id
      $('clip-label').value = item.label || item.name
      $('clip-folder').value = item.folder || ''
      $('clip-shortcut').value = item.shortcut || ''
      $('clip-error').textContent = ''
      $('clip-dialog').showModal()
    }
    row.append(select, edit, remove)
    return row
  }))
  refresh()
}

$('quick-search').oninput = () => showQuickItems()
for (const button of $('quick-types').children) button.onclick = () => {
  quickKind = button.dataset.kind
  showQuickItems()
}
function showFolderForm(open) {
  $('quick-new-folder').setAttribute('aria-expanded', open)
  $('quick-folder-form').hidden = !open
  if (open) $('quick-folder-name').focus()
  else $('quick-new-folder').focus()
}
$('quick-new-folder').onclick = () => showFolderForm($('quick-folder-form').hidden)
$('quick-cancel-folder').onclick = () => showFolderForm(false)
$('quick-folder-form').onsubmit = async event => {
  event.preventDefault()
  if (quickEditing) return
  quickEditing = true
  refresh()
  const result = await call('quick-create-folder', $('quick-folder-name').value)
  quickEditing = false
  if (result?.value) {
    quickFolders = result.value.folders
    quickFolder = result.value.name
    quickKind = ''
    $('quick-search').value = ''
    $('quick-folder-form').reset()
    showFolderForm(false)
    showQuickFolders()
    showQuickItems()
    notice('Dossier créé.')
  } else refresh()
}
$('clip-cancel').onclick = () => $('clip-dialog').close()
$('clip-edit').onsubmit = async event => {
  event.preventDefault()
  if (quickEditing) return
  quickEditing = true
  try {
    const result = await window.desktop.call('quick-edit', editingClip, {
      label: $('clip-label').value, folder: $('clip-folder').value,
      shortcut: $('clip-shortcut').value.replace(/MAJ/gi, 'Shift').replace(/\s/g, '')
    })
    if (result.error) {
      $('clip-error').textContent = result.error
      return
    }
    $('clip-dialog').close()
    showQuickItems(result.value)
  } catch { $('clip-error').textContent = 'Impossible d’enregistrer le clip.' }
  finally {
    quickEditing = false
    refresh()
  }
}

$('nav-toggle').onclick = () => {
  const toggle = $('nav-toggle')
  const expanded = toggle.getAttribute('aria-expanded') !== 'true'
  const label = expanded ? 'Replier le menu' : 'Déplier le menu'
  toggle.setAttribute('aria-expanded', expanded)
  toggle.setAttribute('aria-label', label)
  toggle.title = label
  $('pages').dataset.expanded = expanded
}

for (const id of pages) $('open-' + id).onclick = async () => {
  page = id
  refresh()
  if (id === 'admin') await loadAdmin()
}

for (const [id, key] of [['theme', 'theme'], ['motion', 'motion'], ['wallpaper-choice', 'wallpaper'], ['hud', 'hud'], ['game-mode', 'game'], ['hide-own', 'hideOwn'], ['silent-send', 'silentSend']]) {
  $(id).onchange = () => call('save-settings', { [key]: $(id).type === 'checkbox' ? $(id).checked : $(id).value })
}
document.addEventListener('visibilitychange', playWallpaper)
reducedMotion.addEventListener('change', applyMotion)
// Compare successive samples, excluding pauses, seeks and background throttling.
const background = $('animated-wallpaper')
for (const event of ['playing', 'pause', 'seeking', 'emptied']) {
  background.addEventListener(event, () => { playbackSample = null })
}
background.addEventListener('timeupdate', () => {
  if (background.paused || background.seeking || background.hidden || document.hidden ||
      !state.wallpaper?.hdUrl || background.getAttribute('src') !== state.wallpaper.url) return
  const previous = playbackSample
  const current = background.getVideoPlaybackQuality()
  if (!previous) { playbackSample = current; return }
  if (current.creationTime - previous.creationTime < 3000) return
  playbackSample = current
  const frames = current.totalVideoFrames - previous.totalVideoFrames
  if (frames > 0 && current.droppedVideoFrames - previous.droppedVideoFrames > frames * 0.15) fallbackWallpaper()
})
$('wallpaper-choice').addEventListener('change', () => { $('wallpaper-status').textContent = '' })
$('wallpaper-import').onclick = async () => {
  const button = $('wallpaper-import')
  button.disabled = true
  $('wallpaper-status').textContent = 'Préparation du fond en 4K à 60 i/s…'
  try {
    const result = await call('wallpaper-import')
    $('wallpaper-status').textContent = result?.value ? 'Fond personnalisé enregistré.' : ''
  } finally { button.disabled = false }
}
$('animated-wallpaper').onerror = () => {
  if ($('animated-wallpaper').getAttribute('src') && !fallbackWallpaper()) $('wallpaper-status').textContent = 'Le fond vidéo ne peut pas être lu.'
}
$('hud').oninput = () => { $('hud-size').value = $('hud').value + ' %' }
$('stop-show').onclick = async () => {
  if (await call('stop-show')) notice('Live-Chat arrêté.')
}

const adminLabels = {
  ban: 'Bannir', unban: 'Débannir', kick: 'Expulser', mute: 'Bloquer les envois', unmute: 'Autoriser les envois',
  approve: 'Approuver', grant: 'Nommer admin', revoke: 'Retirer le rôle admin', restrict: 'Modifier les conditions d’accès'
}
let adminBusy = false
async function loadAdmin(action) {
  if (adminBusy || !state.admin) return
  adminBusy = true
  try {
    const result = await call('admin', action)
    if (!result?.value || !state.admin) return
    const { members, logs, rights, restricted, self, owner } = result.value
    $('restrict-label').hidden = rights !== 'owner'
    $('restrict-help').hidden = rights !== 'owner'
    $('restrict-room').checked = restricted
    $('admin-members').replaceChildren(...members.map(member => {
      const row = document.createElement('li')
      const label = document.createElement('strong')
      label.textContent = member.name + (member.id === self ? ' · Toi' : '') +
        (member.banned ? ' · Banni' : member.online ? ' · En ligne' : ' · Hors ligne') +
        (member.admin ? ' · Admin' : '') + (member.muted ? ' · Envois bloqués' : '')
      row.append(label)
      if (member.id === self || member.id === owner || (member.admin && rights !== 'owner')) return row
      const buttons = document.createElement('div')
      buttons.className = 'row'
      const actions = [member.banned ? 'unban' : 'ban', member.muted ? 'unmute' : 'mute']
      if (member.online) actions.push('kick')
      if (restricted && !member.approved) actions.push('approve')
      if (rights === 'owner') actions.push(member.admin ? 'revoke' : 'grant')
      for (const name of actions) {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'quiet'
        button.textContent = adminLabels[name]
        button.onclick = () => loadAdmin({ action: name, target: member.id, reason: $('admin-reason').value })
        buttons.append(button)
      }
      row.append(buttons)
      return row
    }))
    $('admin-logs').replaceChildren(...logs.map(log => {
      const row = document.createElement('li')
      const date = new Date(log.at).toLocaleString('fr-FR')
      row.textContent = [date, log.actor, adminLabels[log.action], log.target, log.reason].filter(Boolean).join(' · ')
      return row
    }))
    if (action) $('admin-reason').value = ''
  } finally { adminBusy = false }
}
$('admin-refresh').onclick = () => loadAdmin()
$('restrict-room').onchange = () => loadAdmin({ action: 'restrict', enabled: $('restrict-room').checked })

$('quick-import').onclick = async () => {
  if (quickEditing || sending) return
  quickEditing = true
  refresh()
  notice('Importation des clips…')
  const result = await call('quick-import', quickFolder)
  quickEditing = false
  if (result?.value) {
    const { items, added, skipped } = result.value
    if (added) {
      quickKind = ''
      $('quick-search').value = ''
    }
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

function updateDuration(resetVideo = false) {
  const field = $('seconds')
  const hint = $('seconds-hint')
  videoMaximum = attachmentDuration
  const newMode = videoMaximum ? 'video' : 'standard'
  if (durationMode === 'standard' && newMode === 'video') standardSeconds = field.value || '7'
  if (newMode !== durationMode || newMode === 'video' && resetVideo) {
    field.value = newMode === 'video' ? videoMaximum : standardSeconds
  }
  durationMode = newMode
  field.min = videoMaximum ? '0.001' : '1'
  field.step = videoMaximum ? 'any' : '1'
  field.max = videoMaximum || 45
  hint.hidden = !videoMaximum
  hint.textContent = videoMaximum
    ? 'Durée de la vidéo : ' + new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 }).format(videoMaximum) + ' s'
    : ''
}

function showAttachment(item) {
  attached = !!item
  $('virtual-media').hidden = true
  $('virtual-media').removeAttribute('src')
  attachmentDuration = item?.seconds
  if (item) {
    const unit = item.size >= 1e9 ? 'gigabyte' : 'megabyte'
    const size = new Intl.NumberFormat('fr-FR', { style: 'unit', unit, maximumFractionDigits: 2 })
      .format(item.size / (unit === 'gigabyte' ? 1e9 : 1e6))
    $('file-name').textContent = item.name + ' · ' + size
  } else $('file-name').textContent = fileHint()
  $('remove').hidden = !attached
  $('soundtrack').hidden = item?.kind !== 'image'
  $('send-quality').hidden = item?.kind !== 'video' && !item?.gif
  showSoundtrack('')
  updateDuration(true)
  drawPlacement()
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
$('seconds').oninput = () => {
  if (videoMaximum && $('seconds').valueAsNumber > videoMaximum) $('seconds').value = videoMaximum
}
$('caption-text').oninput = () => {
  $('length').textContent = $('caption-text').value.length + ' / 240'
  drawPlacement()
}
for (const name of ['size', 'volume']) {
  $(name).oninput = () => {
    $(name + '-label').textContent = $(name).value + ' %'
    if (name === 'size') drawPlacement()
  }
}
function drawPlacement() {
  const clip = $('virtual-clip')
  const point = freePlacement || { x: anchors[position[1]], y: anchors[position[0]] }
  clip.style.setProperty('--x', point.x + '%')
  clip.style.setProperty('--y', point.y + '%')
  clip.style.setProperty('--size', $('size').value + '%')
  $('virtual-label').textContent = $('virtual-media').hidden ? $('caption-text').value.trim() || 'Aperçu' : ''
}

function placeAt(x, y) {
  const limit = value => Math.max(0, Math.min(100, Math.round(value)))
  freePlacement = { x: limit(x), y: limit(y) }
  const nearest = value => value < 25 ? 0 : value > 75 ? 2 : 1
  position = 'tmb'[nearest(freePlacement.y)] + 'lcr'[nearest(freePlacement.x)]
  for (const option of $('position').children) option.setAttribute('aria-pressed', option.dataset.position === position)
  drawPlacement()
}

const preview = $('virtual-clip')
let previewDrag
preview.onpointerdown = event => {
  if (event.button !== 0) return
  preview.setPointerCapture(event.pointerId)
  previewDrag = { x: event.clientX, y: event.clientY, point: freePlacement || { x: anchors[position[1]], y: anchors[position[0]] } }
}
preview.onpointermove = event => {
  if (!previewDrag) return
  const screen = $('virtual-screen')
  placeAt(
    previewDrag.point.x + 100 * (event.clientX - previewDrag.x) / Math.max(1, screen.clientWidth - preview.offsetWidth),
    previewDrag.point.y + 100 * (event.clientY - previewDrag.y) / Math.max(1, screen.clientHeight - preview.offsetHeight)
  )
}
preview.onlostpointercapture = () => { previewDrag = undefined }
preview.onkeydown = event => {
  const movement = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] }[event.key]
  if (!movement) return
  event.preventDefault()
  const point = freePlacement || { x: anchors[position[1]], y: anchors[position[0]] }
  placeAt(point.x + movement[0], point.y + movement[1])
}
$('position').onclick = event => {
  const button = event.target.closest('button')
  if (!button) return
  position = button.dataset.position
  freePlacement = undefined
  for (const option of $('position').children) option.setAttribute('aria-pressed', option === button)
  drawPlacement()
}
$('compose').onsubmit = async event => {
  event.preventDefault()
  if (sending) return
  sending = true
  refresh()
  notice('Envoi en cours…')
  const result = await call('broadcast', {
    text: $('caption-text').value, position, caption: $('caption').value,
    seconds: $('seconds').value, size: $('size').value, volume: $('volume').value,
    uhd: !$('send-quality').hidden && $('send-uhd').checked, ...freePlacement
  })
  if (result) {
    notice('Message ajouté à la file du salon.')
    if (!motionReduced() && page === 'chat') {
      $('send').animate([
        { transform: 'scale(.985)', filter: 'brightness(1.18)' },
        { transform: 'scale(1)', filter: 'brightness(1)' }
      ], { duration: 340, easing: 'cubic-bezier(.22, 1, .36, 1)' })
    }
  }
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
window.desktop.on('wallpaper-visible', visible => {
  wallpaperVisible = visible
  playWallpaper()
})
window.desktop.on('wallpaper-covered', covered => {
  wallpaperCovered = covered
  playWallpaper()
})
window.desktop.on('attachment', showAttachment)
window.desktop.on('attachment-thumbnail', data => {
  $('virtual-media').src = data
  $('virtual-media').hidden = false
  drawPlacement()
})
window.desktop.on('mix-progress', value => {
  if (sending) notice('Préparation de l’image et du son… ' + value + ' %')
})
window.desktop.on('movie-progress', value => {
  if (sending) notice('Préparation de la vidéo… ' + value + ' %')
})
window.desktop.on('notice', message => notice(message, true))
window.desktop.on('room-sanction', ({ kind, reason }) => {
  const dialog = $('sanction-dialog')
  const banned = kind === 'ban'
  dialog.dataset.kind = kind
  $('sanction-title').textContent = banned ? 'Tu as été banni du salon' : 'Tes envois sont bloqués'
  $('sanction-message').textContent = banned ? 'Tu ne peux plus rejoindre ce salon tant que le ban est actif.'
    : 'Tu ne peux plus rien envoyer dans ce salon. Tu peux toujours recevoir les Live-Chats des autres.'
  $('sanction-reason').textContent = reason ? 'Motif : ' + reason : 'Aucun motif renseigné.'
  if (!dialog.open) dialog.showModal()
})
window.desktop.on('tiktok-fallback', available => { $('open-tiktok').hidden = !available })
window.desktop.on('discord-status', message => { $('discord-status').textContent = message })
window.desktop.on('upload-progress', progress => {
  if (sending) notice(progress === 100 ? 'Fichier transféré. Mise en file…' : 'Transfert du fichier… ' + progress + ' %')
})
void call('state').then(async result => {
  if (!result?.value) return
  refresh(result.value)
  const [clips, folders] = await Promise.all([call('quick-list'), call('quick-folders')])
  quickFolders = folders?.value || []
  showQuickItems(clips?.value || [])
})
drawPlacement()
