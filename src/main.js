const { app, BrowserWindow, dialog, ipcMain, clipboard, screen, shell, nativeImage } = require('electron')
const path = require('node:path')
const fs = require('node:fs/promises')
const { spawn } = require('node:child_process')
const { Resolver } = require('node:dns/promises')
const { WebSocket } = require('ws')
const { address, AVATAR_MAX_LENGTH, PUBLIC_ROOM_FILE_LIMIT, normalize, normalizeProfile, POSITIONS, videoSeconds } = require('./protocol')
const { startRelay } = require('./relay')
const { connectDiscord } = require('./discord')
const { sendMedia, sendRequest, sendLink, jsonPost } = require('./send')
const { checkForUpdate, compareVersions } = require('./updates')
const { installUpdate, newestInstallation } = require('./install-update')
const { mediaUrl } = require('./media-link')
const { resolveTikTok, validTikTokPost } = require('./tiktok')
const { findPublicRoom, installMediaHeaders } = require('./public-room')
const { createTray } = require('./tray')
const { createEditor, discardRender, localSource, mediaFilters, renderTemporary } = require('./editor-window')
const { QUICKTIME, LOCAL_FORMATS } = require('./local-formats')
const { inspectMedia } = require('./video-render')
const { createQuickMedia } = require('./quick-media')
const tunnelDns = new Resolver({ timeout: 1500, tries: 1 })

let panel, overlay, room, relay, tunnel, publicAddress, closeDiscord, selectedFile
let hosting = false
let connectingDiscord = false
let tray, publicLookup, publicRetry
let publicMode = false
let publicUnavailable = false
let quitting = false
let updateState = app.isPackaged ? { phase: 'checking' } : null
let requiredVersion
let updateInProgress = false
let updateTimer
const updateShutdown = new AbortController()
let muted = false
let paused = false
let tiktokFallback
let profile
let savingProfile = false
let sending = false
let selectedAudio

const fileAt = name => path.join(__dirname, name)
const profilePath = () => path.join(app.getPath('userData'), 'profile.json')
const quickMedia = createQuickMedia(() => app.getPath('userData'))
const panelSend = (channel, value) => {
  if (panel && !panel.isDestroyed()) panel.webContents.send(channel, value)
}
const overlaySend = (channel, value) => {
  if (overlay && !overlay.isDestroyed()) overlay.webContents.send(channel, value)
}
const state = () => ({
  origin: room?.origin || '', connected: !!room?.connected, count: room?.count || 0, members: room?.members,
  hosting: !!relay, publicAddress: publicAddress || '', muted, paused, publicMode, publicUnavailable,
  discord: !!closeDiscord, update: updateState
})
const reportState = () => panelSend('room-state', state())

function reportProfile(socket = room?.socket) {
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: 'profile', name: profile?.name }))
  }
}

function setAttachment(source) {
  if (sending) throw new Error('Un envoi est déjà en cours.')
  void discardRender(selectedFile)
  selectedFile = source
  selectedAudio = null
  const kind = LOCAL_FORMATS[source?.type]?.[0]
  const attachment = source && {
    name: source.name || path.basename(source.file), size: source.size, kind,
    ...(kind === 'video' && source.duration && { seconds: videoSeconds(undefined, source.duration) })
  }
  panelSend('attachment', attachment)
  return attachment
}

const editor = createEditor({
  canOpen: () => !quitting && !updateState,
  onAttach: source => {
    if (updateState || quitting) throw new Error('La mise à jour est en cours.')
    setAttachment(source)
    showPanel()
  }
})

function disconnect() {
  publicMode = false
  publicUnavailable = false
  publicLookup?.abort()
  publicLookup = undefined
  clearTimeout(publicRetry)
  const previous = room
  room = null
  tiktokFallback = undefined
  panelSend('tiktok-fallback', false)
  if (previous) {
    previous.abort.abort()
    clearTimeout(previous.retry)
    previous.socket?.close()
  }
  overlaySend('clear-shows')
  if (overlay && !overlay.isDestroyed()) overlay.hide()
  reportState()
}

function connect(origin, key, isPublic = false) {
  disconnect()
  publicMode = isPublic
  const connection = { origin, key, attempts: 0, count: 0, offset: 0, abort: new AbortController() }
  room = connection
  const events = new URL('/events', origin)
  events.protocol = events.protocol === 'https:' ? 'wss:' : 'ws:'

  function display(event) {
    if (paused || !event || !['video', 'audio', 'image', 'text', 'tiktok'].includes(event.kind)) return
    if (!/^[a-f0-9-]{36}$/.test(event.id) || !POSITIONS.includes(event.position) ||
        !Number.isFinite(event.startAt) || !Number.isFinite(event.endsAt)) return
    if (event.kind === 'tiktok' && !validTikTokPost(event.tiktok?.url, event.tiktok?.id)) return
    overlaySend('show-media', {
      id: event.id, kind: event.kind, ...normalize(event),
      fileSize: event.fileSize, publicRoom: isPublic,
      tiktok: event.tiktok,
      startAt: event.startAt - connection.offset, endsAt: event.endsAt - connection.offset,
      url: new URL('/media/' + event.id, origin).href
    })
  }

  function open() {
    if (room !== connection) return
    const socket = new WebSocket(events, {
      headers: { Authorization: 'Bearer ' + key, 'X-Live-Chat-Version': app.getVersion() },
      handshakeTimeout: isPublic ? 20000 : 8000, maxPayload: 48 * 1024
    })
    connection.socket = socket
    let refused = false
    socket.on('unexpected-response', (request, response) => {
      response.resume()
      if (app.isPackaged && isPublic && response.statusCode === 426 && room === connection) {
        const minimum = response.headers['x-live-chat-minimum-version']
        if (compareVersions(minimum, app.getVersion()) === 1) {
          requiredVersion = minimum
          setUpdate({ phase: 'checking' })
          disconnect()
          void enforceUpdate()
        }
      }
      refused = [401, 403, 404].includes(response.statusCode)
      if (room === connection && refused && !isPublic) panelSend('notice', 'Accès refusé. Vérifie l’invitation.')
      request.destroy()
      socket.terminate()
    })
    socket.on('open', () => {
      if (room !== connection) return socket.close()
      publicUnavailable = false
      connection.connected = true
      connection.attempts = 0
      reportProfile(socket)
      reportState()
    })
    let watchdog
    function resetWatchdog() {
      clearTimeout(watchdog)
      watchdog = setTimeout(() => socket.terminate(), 55000)
    }
    if (isPublic) {
      socket.on('open', resetWatchdog)
      socket.on('ping', resetWatchdog)
    }
    socket.on('message', raw => {
      if (room !== connection) return
      let message
      try { message = JSON.parse(raw.toString()) } catch { return }
      if (!message || typeof message !== 'object') return
      if (Number.isFinite(message.now)) connection.offset = message.now - Date.now()
      if (Number.isInteger(message.count) && message.count >= 0) {
        connection.count = message.count
        connection.members = Array.isArray(message.members)
          ? message.members.slice(0, 24).map(name => normalizeProfile({ name })?.name || null)
          : undefined
        reportState()
      }
      if (Array.isArray(message.pending)) message.pending.slice(0, 5).forEach(display)
      if (message.event) display(message.event)
    })
    socket.on('error', () => {})
    socket.on('close', () => {
      clearTimeout(watchdog)
      if (room !== connection) return
      if (isPublic) publicUnavailable = true
      connection.connected = false
      connection.count = 0
      connection.members = undefined
      reportState()
      if (isPublic) {
        connection.retry = setTimeout(discoverPublic, 4500)
        return
      }
      if (refused) return
      const delay = Math.min(8000, 700 * 2 ** connection.attempts++)
      connection.retry = setTimeout(open, delay)
    })
  }
  open()
  reportState()
}

async function discoverPublic() {
  if (!publicMode || quitting || publicLookup) return
  const lookup = new AbortController()
  publicLookup = lookup
  try {
    const entry = await findPublicRoom(lookup.signal, room?.origin)
    if (!lookup.signal.aborted) connect(entry.origin, entry.key, true)
  } catch {
    if (!lookup.signal.aborted) {
      publicUnavailable = true
      publicRetry = setTimeout(discoverPublic, 15_000)
      reportState()
    }
  } finally {
    if (publicLookup === lookup) publicLookup = undefined
  }
}

function joinPublic() {
  disconnect()
  publicMode = true
  void discoverPublic()
  reportState()
  return state()
}

function launchTunnel(origin) {
  const binary = app.isPackaged
    ? path.join(process.resourcesPath, 'cloudflared.exe')
    : path.join(app.getAppPath(), 'vendor', 'cloudflared.exe')
  return new Promise((resolve, reject) => {
    const child = spawn(binary, ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', origin], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
    })
    tunnel = child
    let output = ''
    let ready = false
    const timeout = setTimeout(() => {
      child.kill()
      reject(new Error('Le tunnel Internet n’a pas démarré. Vérifie la connexion et réessaie.'))
    }, 25_000)
    const scan = chunk => {
      if (ready) return
      output = (output + chunk.toString()).slice(-8192)
      const found = output.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com\b/)
      if (!found) return
      ready = true
      clearTimeout(timeout)
      resolve(found[0])
    }
    child.stdout.on('data', scan)
    child.stderr.on('data', scan)
    child.on('error', () => {
      clearTimeout(timeout)
      reject(new Error('Impossible de lancer cloudflared.exe.'))
    })
    child.on('exit', () => {
      clearTimeout(timeout)
      reject(new Error('Le tunnel Internet s’est fermé.'))
      if (tunnel !== child) return
      tunnel = null
      publicAddress = null
      reportState()
      if (ready) panelSend('notice', 'Le tunnel Internet s’est fermé. Relance le partage.')
    })
  })
}

async function openPublicAddress(current) {
  const origin = await launchTunnel(current.origin)
  const child = tunnel
  const deadline = Date.now() + 32_000
  while (Date.now() < deadline && relay === current && tunnel === child && child) {
    try {
      // Avoid caching a negative lookup in Windows while Cloudflare publishes the new name.
      await tunnelDns.resolve4(new URL(origin).hostname)
      const check = await fetch(origin + '/health', { signal: AbortSignal.timeout(2000) })
      if (check.ok && (await check.json()).ok && relay === current && tunnel === child) return origin
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 750))
  }
  throw new Error('Le lien Internet n’a pas répondu.')
}

async function host() {
  if (hosting || (relay && publicAddress)) return state()
  hosting = true
  try {
    if (!relay) {
      relay = await startRelay()
      connect(relay.origin, relay.key)
    }
    const current = relay
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        publicAddress = await openPublicAddress(current)
        reportState()
        return state()
      } catch {
        const child = tunnel
        tunnel = null
        child?.kill()
        if (relay !== current) throw new Error('Le salon a été fermé.')
      }
    }
    throw new Error('Le salon local fonctionne. Le tunnel Internet a échoué deux fois. Réessaie le partage.')
  } finally {
    hosting = false
    reportState()
  }
}

function stopHost() {
  closeDiscord?.()
  closeDiscord = null
  const child = tunnel
  tunnel = null
  child?.kill()
  publicAddress = null
  if (relay && room?.origin === relay.origin) disconnect()
  relay?.close()
  relay = null
  reportState()
}

function overlayBounds() {
  overlay?.setBounds(screen.getPrimaryDisplay().bounds)
}

function handler(name, callback) {
  ipcMain.handle(name, async (event, ...args) => {
    if (!panel || event.sender !== panel.webContents || event.senderFrame !== panel.webContents.mainFrame) {
      return { error: 'Action refusée.' }
    }
    if (updateState && !['state', 'profile-read', 'quick-list', 'update-retry', 'update-quit'].includes(name)) {
      return { error: 'La mise à jour est en cours.' }
    }
    try { return { value: await callback(...args) } } catch (error) {
      return { error: error.message || 'Action impossible.' }
    }
  })
}

handler('state', state)
handler('profile-read', () => profile)
handler('profile-photo', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(panel, {
    properties: ['openFile'],
    filters: [{ name: 'Photos PNG ou JPEG', extensions: ['png', 'jpg', 'jpeg'] }]
  })
  if (canceled) return undefined
  const file = filePaths[0]
  if ((await fs.stat(file)).size > 8 * 1024 * 1024) throw new Error('Choisis une photo de 8 Mo maximum.')
  const image = nativeImage.createFromPath(file)
  if (image.isEmpty()) throw new Error('Impossible de lire cette photo.')
  const { width, height } = image.getSize()
  const side = Math.min(width, height)
  const square = image.crop({
    x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side
  }).resize({ width: 48, height: 48, quality: 'best' })
  for (const quality of [78, 60, 42]) {
    const avatar = square.toJPEG(quality).toString('base64')
    if (avatar.length > 0 && avatar.length <= AVATAR_MAX_LENGTH) return avatar
  }
  throw new Error('Impossible de préparer cette photo.')
})
handler('profile-save', async input => {
  const next = normalizeProfile(input)
  if (!next) throw new Error('Choisis un pseudo.')
  if (savingProfile) throw new Error('Le profil est déjà en cours d’enregistrement.')
  savingProfile = true
  const temporary = profilePath() + '.tmp'
  try {
    await fs.mkdir(app.getPath('userData'), { recursive: true })
    await fs.writeFile(temporary, JSON.stringify(next), 'utf8')
    await fs.rename(temporary, profilePath())
    profile = next
    reportProfile()
    return profile
  } finally {
    savingProfile = false
  }
})
handler('update-retry', () => { void enforceUpdate() })
handler('update-quit', () => { setImmediate(() => app.quit()) })
handler('open-tiktok', async () => {
  if (tiktokFallback) await shell.openExternal(tiktokFallback)
})
handler('probe-tiktok', link => resolveTikTok(link))
handler('host', host)
handler('stop-host', () => { stopHost(); return joinPublic() })
handler('join-public', () => {
  if (relay) throw new Error('Ferme le salon que tu héberges avant d’en rejoindre un autre.')
  return joinPublic()
})
handler('join', invite => {
  if (relay) throw new Error('Ferme le salon que tu héberges avant d’en rejoindre un autre.')
  let url
  try { url = new URL(String(invite).trim()) } catch { throw new Error('Colle le lien d’invitation complet.') }
  const key = url.hash.slice(1)
  url.hash = ''
  const origin = address(url.href)
  if (!/^[a-zA-Z0-9_-]{32}$/.test(key)) throw new Error('Le lien d’invitation ne contient pas de code valide.')
  connect(origin, key)
  return state()
})
handler('disconnect', () => {
  if (relay) throw new Error('Utilise « Fermer le salon » pour arrêter le partage.')
  disconnect()
})
handler('copy-invite', () => {
  if (!relay || !publicAddress) throw new Error('Le lien Internet n’est pas encore prêt.')
  clipboard.writeText(publicAddress + '/#' + relay.key)
})
handler('copy-webhook', () => {
  if (!relay || !publicAddress) throw new Error('Démarre le partage Internet.')
  clipboard.writeText(JSON.stringify({ url: publicAddress + '/webhook', authorization: 'Bearer ' + relay.webhook }, null, 2))
})
handler('choose-file', async () => {
  if (sending) throw new Error('Un envoi est déjà en cours.')
  const result = await dialog.showOpenDialog(panel, {
    properties: ['openFile'],
    filters: mediaFilters(['video', 'image', 'audio'], 'Vidéos, images, GIF et sons')
  })
  if (result.canceled) return undefined
  const source = await localSource(result.filePaths[0], ['video', 'image', 'audio'])
  if (source.kind === 'video') {
    const details = await inspectMedia(source, AbortSignal.timeout(12000))
    if (!details.hasVideo || !details.duration) throw new Error('Impossible de lire la durée de cette vidéo.')
    Object.assign(source, details)
  }
  return setAttachment(source)
})
handler('remove-file', () => setAttachment(null))
handler('choose-soundtrack', async () => {
  const visual = selectedFile
  if (sending || visual?.kind !== 'image') throw new Error('Choisis une image ou un GIF.')
  const { canceled, filePaths } = await dialog.showOpenDialog(panel, {
    properties: ['openFile'], filters: mediaFilters(['audio'], 'Sons')
  })
  if (canceled) return undefined
  const audio = await localSource(filePaths[0], ['audio'])
  if (selectedFile !== visual || sending) throw new Error('La pièce jointe a changé.')
  selectedAudio = audio
  return audio.name
})
handler('remove-soundtrack', () => {
  if (sending) throw new Error('Un envoi est déjà en cours.')
  selectedAudio = null
})
handler('open-editor', () => editor.open())
async function broadcast(input, source, soundtrack) {
  if (!room?.connected) throw new Error('Connecte-toi à un salon avant l’envoi.')
  if (sending) throw new Error('Un envoi est déjà en cours.')
  const current = room
  const options = normalize({ ...input, senderName: profile?.name, senderAvatar: profile?.avatar })
  let link = typeof input?.link === 'string' ? input.link.trim() : ''
  if (!source && !link && typeof input?.text === 'string' && /^https:\/\/\S+$/i.test(input.text.trim())) {
    link = input.text.trim()
    options.text = ''
  }
  if (source && link) throw new Error('Choisis un fichier ou un lien pour cet envoi.')
  if (!source && !link && !options.text) throw new Error('Ajoute un texte, un fichier ou un lien.')
  sending = true
  let clip
  try {
    if (link) return await sendLink(current, mediaUrl(link).href, {
      ...options, seconds: input.seconds === '' ? undefined : input.seconds,
      tiktokId: input.tiktokId, tiktokDuration: input.tiktokDuration
    })
    if (LOCAL_FORMATS[source?.type]?.[0] === 'video' && source.duration) {
      options.seconds = videoSeconds(input.seconds, source.duration)
    }
    if (source?.type === QUICKTIME) {
      const { signal } = current.abort
      panelSend('movie-progress', 0)
      clip = await renderTemporary({
        clips: [{ source, start: 0, seconds: options.seconds, volume: 100 }]
      }, { signal, onProgress: progress => panelSend('movie-progress', progress) })
    } else if (soundtrack) {
      clip = await renderTemporary({
        clips: [{ source, start: 0, seconds: options.seconds, volume: 0 }],
        soundtrack: { source: soundtrack, start: 0, offset: 0, volume: 100 }
      }, { signal: current.abort.signal, onProgress: progress => panelSend('mix-progress', progress) })
    }
    if (current === room && publicMode && (clip || source)?.size > PUBLIC_ROOM_FILE_LIMIT) {
      throw new Error('Le fichier dépasse 100 Mo, la limite du salon public.')
    }
    if (source) return await sendMedia(current, clip || source, options, progress => panelSend('upload-progress', progress))
    return await sendRequest(current, '/broadcast', jsonPost(options))
  } finally {
    await discardRender(clip)
    sending = false
  }
}
handler('broadcast', input => broadcast(input, selectedFile, selectedAudio))
handler('quick-list', quickMedia.list)
handler('quick-import', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(panel, {
    properties: ['openFile', 'multiSelections'],
    filters: mediaFilters(['video', 'audio'], 'Vidéos et sons')
  })
  return canceled ? undefined : quickMedia.importFiles(filePaths)
})
handler('quick-remove', id => {
  if (sending) throw new Error('Un envoi est déjà en cours.')
  if (selectedFile?.id === id) throw new Error('Retire ce clip du formulaire avant de le supprimer de la collection.')
  return quickMedia.remove(id)
})
handler('quick-select', id => quickMedia.withSource(id, setAttachment))
handler('mute', () => {
  muted = !muted
  overlaySend('mute-media', muted)
  reportState()
})
handler('pause', () => {
  paused = !paused
  if (paused) {
    overlaySend('clear-shows')
    overlay.hide()
  }
  reportState()
})
handler('discord-connect', async config => {
  if (!relay) throw new Error('Crée un salon avant de connecter Discord.')
  if (connectingDiscord) throw new Error('Connexion Discord en cours.')
  if (!config.token?.trim() || !/^\d{17,22}$/.test(config.channel) ||
      (config.webhook && !/^\d{17,22}$/.test(config.webhook))) throw new Error('Vérifie le jeton et les ID Discord.')
  connectingDiscord = true
  const current = relay
  closeDiscord?.()
  closeDiscord = null
  try {
    const close = await connectDiscord({ ...config, token: config.token.trim() },
      current,
      message => { if (current === relay) panelSend('discord-status', message) })
    if (relay === current) closeDiscord = close
    else close()
  } finally {
    connectingDiscord = false
    reportState()
  }
})
handler('discord-disconnect', () => {
  closeDiscord?.()
  closeDiscord = null
  reportState()
})

ipcMain.on('overlay-visible', (event, visible) => {
  if (event.sender !== overlay?.webContents) return
  if (visible && !paused && room) {
    overlayBounds()
    overlay.showInactive()
    overlay.moveTop()
  } else overlay.hide()
})
ipcMain.on('overlay-error', (event, reason, post) => {
  if (event.sender !== overlay?.webContents) return
  if ((reason === 'tiktok-limit' || reason === 'tiktok-playback') && validTikTokPost(post?.url, post?.id)) {
    tiktokFallback = post.url
    panelSend('tiktok-fallback', true)
    panelSend('notice', reason === 'tiktok-limit'
      ? 'TikTok limite temporairement la lecture intégrée.'
      : 'Le lecteur TikTok n’a pas pu lancer cette vidéo.')
    return
  }
  panelSend('notice', 'Ce média n’a pas pu être lu sur ce PC.')
})

function setUpdate(value) {
  updateState = value
  reportState()
}

function restartInto(exe) {
  const args = ['--user-data-dir=' + app.getPath('userData')]
  app.relaunch({ execPath: exe, args })
  app.quit()
}

async function enforceUpdate() {
  if (!app.isPackaged || updateInProgress || quitting) return
  updateInProgress = true
  const installed = app.getVersion()
  const destination = path.join(app.getPath('userData'), 'versions')
  const requirement = path.join(destination, 'required-version.txt')
  try {
    const saved = await fs.readFile(requirement, 'utf8').catch(() => '')
    if (compareVersions(saved, installed) === 1 &&
        (!requiredVersion || compareVersions(saved, requiredVersion) === 1)) requiredVersion = saved
    const available = await newestInstallation(destination, installed)
    if (available && (!requiredVersion || compareVersions(available.version, requiredVersion) >= 0)) {
      restartInto(available.exe)
      return
    }
    const latest = await checkForUpdate(installed)
    if (latest && (!requiredVersion || compareVersions(latest.version, requiredVersion) >= 0)) {
      requiredVersion = latest.version
      disconnect()
      showPanel()
      setUpdate({ phase: 'downloading', version: requiredVersion, progress: 0 })
      await fs.mkdir(destination, { recursive: true })
      await fs.writeFile(requirement, requiredVersion)
      const exe = await installUpdate(destination, latest, {
        signal: AbortSignal.any([updateShutdown.signal, AbortSignal.timeout(15 * 60_000)]),
        progress: value => setUpdate({
          phase: value === null ? 'installing' : 'downloading', version: requiredVersion, progress: value
        })
      })
      if (!quitting) restartInto(exe)
      return
    }
    if (requiredVersion) throw new Error('La mise à jour requise est temporairement indisponible.')
  } catch (error) {
    if (quitting) return
    if (requiredVersion) {
      setUpdate({ phase: 'failed', version: requiredVersion, error: error.message })
      return
    }
  } finally {
    updateInProgress = false
  }
  if (quitting) return
  const initialCheck = updateState?.phase === 'checking'
  setUpdate(null)
  if (initialCheck && !room && !relay) joinPublic()
}

async function start() {
  profile = await fs.readFile(profilePath(), 'utf8').then(JSON.parse).then(normalizeProfile).catch(() => null)
  const settings = { contextIsolation: true, sandbox: true, nodeIntegration: false }
  panel = new BrowserWindow({
    width: 1060, height: 810, minWidth: 650, minHeight: 610, show: false,
    title: 'Live-Chat', backgroundColor: '#101217', autoHideMenuBar: true,
    webPreferences: { ...settings, preload: fileAt('preload.js') }
  })
  overlay = new BrowserWindow({
    show: false, frame: false, transparent: true, resizable: false, focusable: false, hasShadow: false,
    skipTaskbar: true, fullscreenable: false, movable: false,
    webPreferences: {
      ...settings, preload: fileAt('overlay-preload.js'), backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required'
    }
  })
  overlay.setAlwaysOnTop(true, 'screen-saver')
  installMediaHeaders(overlay.webContents.session)
  overlay.setIgnoreMouseEvents(true)
  overlayBounds()
  screen.on('display-metrics-changed', overlayBounds)
  for (const window of [panel, overlay]) {
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', event => event.preventDefault())
  }
  tray = createTray(showPanel, () => app.quit())
  panel.on('close', event => {
    if (quitting) return
    event.preventDefault()
    panel.hide()
  })
  await Promise.all([panel.loadFile(fileAt('index.html')), overlay.loadFile(fileAt('overlay.html'))])
  panel.show()
  if (app.isPackaged) {
    void enforceUpdate()
    updateTimer = setInterval(enforceUpdate, 5 * 60_000)
  } else joinPublic()
}

function showPanel() {
  if (!panel || panel.isDestroyed()) return
  if (panel.isMinimized()) panel.restore()
  panel.show()
  panel.focus()
}

// Keep the existing profile and invitation when upgrading from the previous name.
if (!app.commandLine.hasSwitch('user-data-dir')) {
  app.setPath('userData', path.join(app.getPath('appData'), 'potes-ecran'))
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', showPanel)
  app.whenReady().then(start).catch(error => {
    dialog.showErrorBox('Live-Chat', error.message)
    app.quit()
  })
  app.on('before-quit', event => {
    if (quitting) return
    quitting = true
    clearInterval(updateTimer)
    updateShutdown.abort()
    disconnect()
    stopHost()
    const cleanup = editor.close()
    if (cleanup) {
      event.preventDefault()
      void cleanup.finally(() => app.quit())
    }
    void discardRender(selectedFile)
    if (tray && !tray.isDestroyed()) tray.destroy()
  })
}
