const { app, BrowserWindow, dialog, ipcMain } = require('electron')
const { constants } = require('node:fs')
const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { pathToFileURL } = require('node:url')
const { MAX_FILE, validMedia } = require('./protocol')
const { QUICKTIME, LOCAL_FORMATS, localMediaType } = require('./local-formats')
const { ASPECTS, MAX_CLIPS, MAX_PROJECT_SECONDS, inspectMedia, makeMoviePreview, makeAudioPreview, readWaveform, renderProject } = require('./video-render')
const MAX_LIBRARY_ITEMS = 250
const MAX_SOUNDS = 24
const TRANSITIONS = new Set(['fade', 'wipeleft', 'wiperight'])
const CAPTION_FIELDS = ['caption', 'caption-start', 'caption-end', 'caption-font', 'caption-color',
  'caption-size', 'caption-bold', 'caption-box', 'caption-x', 'caption-y']

function mediaFilters(kinds, name) {
  const extensions = Object.values(LOCAL_FORMATS).filter(([kind]) => kinds.includes(kind)).flatMap(([, suffixes]) => suffixes)
  return [{ name, extensions }]
}

async function localSource(file, kinds) {
  const type = localMediaType(file)
  const kind = LOCAL_FORMATS[type]?.[0]
  if (!kinds.includes(kind)) throw new Error('Choisis un média compatible.')
  const stat = await fs.stat(file)
  if (!stat.isFile() || !stat.size) throw new Error('Choisis un média valide.')
  if (stat.size > MAX_FILE) throw new Error('Le fichier dépasse 2 Go.')
  return { file, type, kind, name: path.basename(file), size: stat.size }
}

async function describeSource(file, kinds) {
  const source = await localSource(file, kinds)
  if (source.kind !== 'image') {
    Object.assign(source, await inspectMedia(source, AbortSignal.timeout(15000)))
    if (source.duration < .1 || !(source.kind === 'audio' ? source.hasAudio : source.hasVideo)) {
      throw new Error('Média illisible.')
    }
  }
  return source
}

function numeric(value, min, max) {
  if (!Number.isFinite(value) || value < min || value > max) throw new Error('Vérifie les temps et volumes du montage.')
  return Math.round(value * 1000) / 1000
}

function formatProject(input, library, draft = false) {
  if (!Array.isArray(input?.clips) || (!draft && !input.clips.length) || input.clips.length > MAX_CLIPS) {
    throw new Error('Ajoute entre 1 et ' + MAX_CLIPS + ' clips au montage.')
  }
  if (!Object.hasOwn(ASPECTS, input.aspect)) throw new Error('Choisis un format d’image valide.')
  const clips = input.clips.map(clip => {
    const source = library.get(clip?.id)
    if (!source || source.kind === 'audio') throw new Error('Le clip sélectionné est introuvable.')
    const limit = source.kind === 'video' ? source.duration : MAX_PROJECT_SECONDS
    const start = numeric(clip.start, 0, limit)
    const end = numeric(clip.end, start + .099, limit + .001)
    return { source, start, seconds: Math.round((end - start) * 1000) / 1000, volume: 0 }
  })
  for (let index = 0; index + 1 < clips.length; index++) {
    const transition = input.clips[index].transition
    if (!TRANSITIONS.has(transition?.type)) continue
    const limit = Math.floor(Math.min(clips[index].seconds, clips[index + 1].seconds) * 15) / 30
    const seconds = Math.min(limit, Math.round(numeric(transition.seconds, .1, 2) * 30) / 30)
    if (seconds >= .099) clips[index].transition = { type: transition.type, seconds }
  }
  const total = Math.round(clips.reduce((seconds, clip) => seconds + clip.seconds, 0) * 1000) / 1000
  if (total > MAX_PROJECT_SECONDS) throw new Error('La durée maximale est de ' + MAX_PROJECT_SECONDS + ' secondes.')
  if (!Array.isArray(input.sounds) || input.sounds.length > MAX_SOUNDS) throw new Error('Limite de ' + MAX_SOUNDS + ' segments audio.')
  const soundtracks = input.sounds.map(sound => {
    const source = library.get(sound?.id)
    if (!source || (source.kind !== 'audio' && !(source.kind === 'video' && source.hasAudio))) {
      throw new Error('Le son sélectionné est introuvable.')
    }
    const start = numeric(sound.start, 0, Math.max(0, source.duration - .1))
    const end = numeric(sound.end, start + .099, source.duration)
    const length = Math.round((end - start) * 1000) / 1000
    return {
      source, start, end,
      fadeIn: numeric(sound.fadeIn ?? 0, 0, length), fadeOut: numeric(sound.fadeOut ?? 0, 0, length),
      offset: numeric(sound.offset, 0, draft ? MAX_PROJECT_SECONDS : Math.max(0, total - .001)), volume: numeric(sound.volume, 0, 100)
    }
  })
  let caption
  if (input.caption && !draft) {
    const start = numeric(input.caption.start, 0, total)
    const { image } = input.caption
    if (typeof image !== 'string' || image.length > 2_500_000) throw new Error('Texte à l’écran invalide.')
    const png = Buffer.from(image, 'base64')
    const [width, height] = ASPECTS[input.aspect]
    if (png.length < 33 || !validMedia('image/png', png) || png.toString('ascii', 12, 16) !== 'IHDR' ||
        png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height) throw new Error('Texte à l’écran invalide.')
    caption = { png, start, end: numeric(input.caption.end, start + .099, total) }
  }
  return { clips, soundtracks, caption, aspect: input.aspect, quality: input.uhd === true ? 'uhd' : undefined, total }
}

function projectState(input, library) {
  formatProject(input, library, true)
  const getGroup = item => typeof item.group === 'string' && /^[a-f0-9-]{36}$/.test(item.group) ? item.group : undefined
  const clips = input.clips.map(({ id, start, end, group, transition }) => ({
    id, start, end, group: getGroup({ group }),
    ...(TRANSITIONS.has(transition?.type) && { transition: { type: transition.type, seconds: numeric(transition.seconds, .1, 2) } })
  }))
  const sounds = input.sounds.map(({ id, start, end, offset, volume, fadeIn, fadeOut, group }) =>
    ({ id, start, end, offset, volume, fadeIn, fadeOut, group: getGroup({ group }) }))
  const caption = Object.fromEntries(CAPTION_FIELDS.map(id => {
    const value = input.captionFields?.[id]
    return [id, typeof value === 'string' ? value.slice(0, 160) : value === true]
  }))
  return { clips, sounds, aspect: input.aspect, uhd: input.uhd === true, captionFields: caption, position: numeric(input.position ?? 0, 0, MAX_PROJECT_SECONDS) }
}

async function renderTemporary(project, { signal, onProgress }) {
  const cwd = await fs.mkdtemp(path.join(app.getPath('temp'), 'live-chat-video-'))
  const file = path.join(cwd, 'Montage Live-Chat.mp4')
  try {
    const renderSignal = AbortSignal.any([signal, AbortSignal.timeout(10 * 60_000)])
    await renderProject(project, file, { cwd, signal: renderSignal, onProgress })
    const { size } = await fs.stat(file)
    if (!size) throw new Error('Le montage est vide.')
    return { cwd, file, size, type: 'video/mp4' }
  } catch (error) {
    await discardRender({ cwd })
    throw error
  }
}

function discardRender(source) {
  return source?.cwd
    ? fs.rm(source.cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
    : Promise.resolve()
}

function createEditor({ canOpen, onAttach }) {
  const library = new Map()
  const moviePreviews = new Map()
  const audioPreviews = new Map()
  const waveforms = new Map()
  const previewShutdown = new AbortController()
  let window, operation, loadedLibrary, editingLibrary
  let previewRoot, preparingPreview
  let audioQueue = Promise.resolve()
  let waveformQueue = Promise.resolve()
  let projectFile
  const previewJobs = new Set()
  const libraryPath = () => path.join(app.getPath('userData'), 'editor-library.json')
  const list = () => [...library].map(([id, source]) => ({
    id, name: source.name, kind: source.kind, type: source.type, duration: source.duration,
    hasAudio: source.hasAudio, url: pathToFileURL(source.file).href
  }))

  function loadLibrary() {
    loadedLibrary ??= (async () => {
      const entries = await fs.readFile(libraryPath(), 'utf8').then(JSON.parse).catch(() => [])
      if (!Array.isArray(entries)) return
      for (const [id, source] of entries.filter(Array.isArray).slice(0, MAX_LIBRARY_ITEMS)) {
        if (typeof id !== 'string' || typeof source?.file !== 'string' || !path.isAbsolute(source.file)) continue
        const type = localMediaType(source.file)
        const kind = LOCAL_FORMATS[type]?.[0]
        if (kind) library.set(id, { ...source, type, kind, name: path.basename(source.file) })
      }
    })()
    return loadedLibrary
  }

  async function saveLibrary(next) {
    const target = libraryPath()
    const temporary = target + '.' + randomUUID() + '.tmp'
    try {
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(temporary, JSON.stringify([...next]), 'utf8')
      await fs.rename(temporary, target)
    } finally {
      await fs.rm(temporary, { force: true }).catch(() => {})
    }
    library.clear()
    for (const [id, source] of next) library.set(id, source)
  }

  function handler(name, callback) {
    ipcMain.handle('editor-' + name, async (event, ...args) => {
      if (event.sender !== window?.webContents || event.senderFrame !== window.webContents.mainFrame || !canOpen()) {
        return { error: 'Cette action est indisponible.' }
      }
      try { return { value: await callback(...args) } } catch (error) { return { error: error.message } }
    })
  }

  async function editLibrary(callback) {
    if (editingLibrary || operation) throw new Error('Une action est déjà en cours.')
    editingLibrary = true
    try {
      await loadLibrary()
      return await callback()
    } finally {
      editingLibrary = false
    }
  }
  handler('library', async () => {
    await loadLibrary()
    return list()
  })
  const projectFilter = [{ name: 'Projet Live-Chat', extensions: ['livechat'] }]
  handler('save-project', (input, saveAs) => editLibrary(async () => {
    const project = projectState(input, library)
    let target = projectFile
    if (!target || saveAs) {
      const { canceled, filePath } = await dialog.showSaveDialog(window, {
        defaultPath: target || 'Montage Live-Chat.livechat', filters: projectFilter
      })
      if (canceled) return undefined
      target = /\.livechat$/i.test(filePath) ? filePath : filePath + '.livechat'
    }
    const media = Object.fromEntries([...new Set([...project.clips, ...project.sounds].map(item => item.id))]
      .map(id => [id, library.get(id).file]))
    const temporary = path.join(path.dirname(target), '.live-chat-' + randomUUID() + '.tmp')
    try {
      await fs.writeFile(temporary, JSON.stringify({ version: 1, media, project }), { flag: 'wx' })
      await fs.rename(temporary, target)
    } finally { await fs.rm(temporary, { force: true }).catch(() => {}) }
    projectFile = target
    return path.basename(target)
  }))
  handler('open-project', dirty => editLibrary(async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(window, { properties: ['openFile'], filters: projectFilter })
    if (canceled) return undefined
    const file = filePaths[0]
    if ((await fs.stat(file)).size > 512_000) throw new Error('Ce fichier projet est trop volumineux.')
    const stored = JSON.parse(await fs.readFile(file, 'utf8'))
    if (stored?.version !== 1 || !Array.isArray(stored.project?.clips) || stored.project.clips.length > MAX_CLIPS ||
        !Array.isArray(stored.project?.sounds) || stored.project.sounds.length > MAX_SOUNDS) {
      throw new Error('Fichier projet Live-Chat non reconnu.')
    }
    const next = new Map(library)
    const byPath = new Map([...next].map(([id, source]) => [source.file.toLowerCase(), id]))
    const resolved = new Map()
    let updated = false
    for (const item of [...stored.project.clips, ...stored.project.sounds]) {
      const original = stored.media?.[item?.id]
      const kind = typeof original === 'string' && LOCAL_FORMATS[localMediaType(original)]?.[0]
      if (!kind || !path.isAbsolute(original)) throw new Error('Référence de média invalide dans le projet.')
      if (!resolved.has(original)) {
        let id = byPath.get(original.toLowerCase())
        const source = next.get(id)
        if (!source || !(await fs.stat(source.file).catch(() => null))?.isFile()) {
          const replacement = await dialog.showOpenDialog(window, {
            title: 'Retrouver ' + path.basename(original),
            properties: ['openFile'], filters: mediaFilters([kind], 'Média du projet')
          })
          if (replacement.canceled) return undefined
          const found = await describeSource(replacement.filePaths[0], [kind])
          id = byPath.get(found.file.toLowerCase()) || id || randomUUID()
          if (!next.has(id) && next.size >= MAX_LIBRARY_ITEMS) throw new Error('La bibliothèque est pleine.')
          next.set(id, found)
          updated = true
        }
        resolved.set(original, id)
      }
      item.id = resolved.get(original)
    }
    const project = projectState(stored.project, next)
    if (dirty) {
      const choice = await dialog.showMessageBox(window, {
        type: 'question', buttons: ['Annuler', 'Ouvrir le projet'], cancelId: 0, defaultId: 0,
        message: 'Remplacer le montage en cours ?'
      })
      if (choice.response !== 1) return undefined
    }
    if (updated) await saveLibrary(next)
    projectFile = file
    return { name: path.basename(file), project, items: list(), relinked: updated }
  }))
  async function cachedPreview(cache, source, extension, prepare) {
    if (cache.has(source)) return cache.get(source)
    previewRoot ??= fs.mkdtemp(path.join(app.getPath('temp'), 'live-chat-preview-'))
    const task = (async () => {
      const file = path.join(await previewRoot, randomUUID() + extension)
      try {
        await prepare(source, file)
        return pathToFileURL(file).href
      } catch (error) {
        await fs.rm(file, { force: true }).catch(() => {})
        throw error
      }
    })()
    cache.set(source, task)
    previewJobs.add(task)
    try { return await task } catch (error) {
      cache.delete(source)
      throw error
    } finally { previewJobs.delete(task) }
  }

  handler('movie-preview', async id => {
    const source = library.get(id)
    if (source?.type !== QUICKTIME) throw new Error('Vidéo MOV introuvable.')
    if (moviePreviews.has(source)) return moviePreviews.get(source)
    preparingPreview?.abort()
    const controller = new AbortController()
    preparingPreview = controller
    try {
      return await cachedPreview(moviePreviews, source, '.mp4', (item, file) =>
        makeMoviePreview(item, file, AbortSignal.any([controller.signal, AbortSignal.timeout(10 * 60_000)])))
    } finally {
      if (preparingPreview === controller) preparingPreview = undefined
    }
  })
  handler('audio-preview', id => {
    const source = library.get(id)
    if (source?.kind !== 'video' || !source.hasAudio) throw new Error('Bande-son introuvable.')
    return cachedPreview(audioPreviews, source, '.m4a', (item, file) => {
      const task = audioQueue.then(() =>
        makeAudioPreview(item, file, AbortSignal.any([previewShutdown.signal, AbortSignal.timeout(10 * 60_000)])))
      audioQueue = task.catch(() => {})
      return task
    })
  })
  handler('waveform', id => {
    const source = library.get(id)
    if (!source || (source.kind !== 'audio' && !source.hasAudio) || !(source.duration > 0)) throw new Error('Bande-son introuvable.')
    if (waveforms.has(source)) return waveforms.get(source)
    const task = waveformQueue.then(() =>
      readWaveform(source, AbortSignal.any([previewShutdown.signal, AbortSignal.timeout(120000)])))
    waveformQueue = task.catch(() => {})
    waveforms.set(source, task)
    void task.catch(() => { waveforms.delete(source) })
    return task
  })
  handler('import', () => editLibrary(async () => {
    const kinds = ['video', 'image', 'audio']
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      properties: ['openFile', 'multiSelections'],
      filters: mediaFilters(kinds, 'Vidéos, images, GIF et sons')
    })
    if (canceled) return undefined
    const next = new Map(library)
    const paths = new Map([...library].map(([id, source]) => [path.resolve(source.file).toLowerCase(), id]))
    let imported = 0
    let skipped = 0
    for (const file of new Set(filePaths)) {
      const key = path.resolve(file).toLowerCase()
      const existing = paths.get(key)
      if (!existing && next.size >= MAX_LIBRARY_ITEMS) { skipped++; continue }
      try {
        const source = await describeSource(file, kinds)
        const id = existing || randomUUID()
        next.set(id, source)
        paths.set(key, id)
        imported++
      } catch {
        skipped++
      }
    }
    if (imported) await saveLibrary(next)
    return { items: list(), imported, skipped }
  }))
  handler('remove', id => editLibrary(async () => {
    const next = new Map(library)
    if (next.delete(id)) await saveLibrary(next)
    return list()
  }))
  handler('render', async (input, mode) => {
    if (operation || editingLibrary) throw new Error('Une action est déjà en cours.')
    const attach = mode === 'attach'
    const project = formatProject(input, library)
    const task = new AbortController()
    operation = task
    let rendered
    let output
    let temporaryOutput
    try {
      if (!attach) {
        const { canceled, filePath } = await dialog.showSaveDialog(window, {
          defaultPath: 'Montage Live-Chat.mp4', filters: [{ name: 'Vidéo MP4', extensions: ['mp4'] }]
        })
        if (canceled) return undefined
        output = path.extname(filePath).toLowerCase() === '.mp4' ? filePath : filePath + '.mp4'
      }
      rendered = await renderTemporary(project, {
        signal: task.signal,
        onProgress: value => { if (!window.isDestroyed()) window.webContents.send('editor-progress', value) }
      })
      if (attach) {
        const { duration } = await inspectMedia(rendered, AbortSignal.any([task.signal, AbortSignal.timeout(12000)]))
        if (!duration) throw new Error('Impossible de déterminer la durée du montage.')
        onAttach({ ...rendered, duration })
        rendered = undefined
        window.hide()
      } else {
        temporaryOutput = path.join(path.dirname(output), '.live-chat-' + randomUUID() + '.tmp')
        await fs.copyFile(rendered.file, temporaryOutput, constants.COPYFILE_EXCL)
        task.signal.throwIfAborted()
        await fs.rename(temporaryOutput, output)
      }
      return true
    } finally {
      operation = null
      await discardRender(rendered)
      if (temporaryOutput) await fs.rm(temporaryOutput, { force: true }).catch(() => {})
    }
  })
  handler('cancel', () => { operation?.abort() })

  return {
    async open() {
      if (!window) {
        const view = new BrowserWindow({
          width: 1260, height: 840, minWidth: 790, minHeight: 640, show: false,
          title: 'Montage · Live-Chat', backgroundColor: '#11131a', autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true, sandbox: true, nodeIntegration: false,
            preload: path.join(__dirname, 'editor-preload.js')
          }
        })
        window = view
        view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
        view.webContents.on('will-navigate', event => event.preventDefault())
        view.on('close', event => { event.preventDefault(); view.hide() })
        await view.loadFile(path.join(__dirname, 'editor.html')).catch(error => {
          view.destroy()
          window = undefined
          throw error
        })
      }
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
    },
    close() {
      operation?.abort()
      preparingPreview?.abort()
      previewShutdown.abort()
      window?.destroy()
      if (previewRoot) {
        return Promise.allSettled([...previewJobs]).then(() => previewRoot)
          .then(cwd => discardRender({ cwd })).catch(() => {})
      }
    }
  }
}

module.exports = { createEditor, discardRender, localSource, mediaFilters, renderTemporary }
