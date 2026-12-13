const $ = id => document.getElementById(id)
let state = {}
let position = 'br'
let sending = false
let starting = false

function notice(text, error = false) {
  $('notice').textContent = text
  $('notice').dataset.error = error
}

function refresh(next = state) {
  state = next
  const connection = $('connection')
  connection.dataset.online = state.connected
  const online = state.count ? state.count + (state.count === 1 ? ' PC connecté' : ' PC connectés') : 'Connecté'
  connection.querySelector('span').textContent = state.connected ? online : state.origin ? 'Connexion au salon…' : 'Hors ligne'
  if (state.connected && $('notice').textContent === 'Connexion au salon…') notice('Salon rejoint.')
  $('host').hidden = !!state.publicAddress
  $('host').disabled = starting
  $('host').textContent = starting ? 'Ouverture…' : state.hosting ? 'Relancer le partage' : 'Créer un salon'
  $('stop-host').hidden = !state.hosting || starting
  $('invite').hidden = !state.publicAddress
  $('integrations').hidden = !state.hosting
  $('webhook').disabled = !state.publicAddress
  $('join-form').hidden = !!state.hosting
  $('leave').hidden = !state.origin
  $('discord-stop').hidden = !state.discord
  $('mute').textContent = state.muted ? 'Rétablir le son' : 'Couper le son'
  $('pause').textContent = state.paused ? 'Reprendre' : 'Mettre en pause'
  $('mute').setAttribute('aria-pressed', !!state.muted)
  $('pause').setAttribute('aria-pressed', !!state.paused)
  $('send').disabled = !state.connected || sending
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

$('host').onclick = async () => {
  starting = true
  refresh()
  notice('Préparation du lien Internet…')
  const result = await call('host')
  starting = false
  refresh(result?.value || state)
  if (result?.value?.publicAddress) notice('Salon ouvert. Copie l’invitation pour tes amis.')
}
$('stop-host').onclick = async () => {
  if (await call('stop-host')) notice('Salon fermé.')
}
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
$('file').onclick = async () => {
  const result = await call('choose-file')
  if (!result?.value) return
  const { name, size } = result.value
  const unit = size >= 1e9 ? 'gigabyte' : 'megabyte'
  const formatted = new Intl.NumberFormat('fr-FR', { style: 'unit', unit, maximumFractionDigits: 2 })
  $('file-name').textContent = name + ' · ' + formatted.format(size / (unit === 'gigabyte' ? 1e9 : 1e6))
  $('remove').hidden = false
}
$('remove').onclick = async () => {
  if (!await call('remove-file')) return
  $('file-name').textContent = 'Vidéo, GIF ou son · 2 Go max.'
  $('remove').hidden = true
}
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
  notice('Envoi en cours…')
  const result = await call('broadcast', {
    text: $('caption-text').value, position, caption: $('caption').value,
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
window.desktop.on('notice', message => notice(message, true))
window.desktop.on('discord-status', message => { $('discord-status').textContent = message })
window.desktop.on('upload-progress', progress => {
  if (sending) notice(progress === 100 ? 'Fichier transféré. Mise en file…' : 'Transfert du fichier… ' + progress + ' %')
})
void call('state').then(result => { if (result?.value) refresh(result.value) })
