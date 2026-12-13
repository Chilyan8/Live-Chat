const { app, BrowserWindow, dialog, ipcMain } = require('electron')
const { constants } = require('node:fs')
const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { pathToFileURL } = require('node:url')
const { FORMATS, MAX_FILE, mediaType } = require('./protocol')
const { ASPECTS, MAX_CLIPS, MAX_PROJECT_SECONDS, inspectMedia, renderProject } = require('./video-render')

function mediaFilters(kinds, name) {
  const extensions = Object.values(FORMATS).filter(([kind]) => kinds.includes(kind)).flatMap(([, suffixes]) => suffixes)
  return [{ name, extensions }]
}

async function localSource(file, kinds) {
  const type = mediaType(file)
  if (!type || !kinds.includes(FORMATS[type][0])) throw new Error('Choisis un média compatible.')
  const stat = await fs.stat(file)
  if (!stat.isFile() || !stat.size) throw new Error('Choisis un média valide.')
  if (stat.size > MAX_FILE) throw new Error('Le fichier dépasse 2 Go.')
  return { file, type, name: path.basename(file), size: stat.size }
}

function numeric(value, min, max) {
  if (!Number.isFinite(value) || value < min || value > max) throw new Error('Vérifie les temps et volumes du montage.')
  return Math.round(value * 1000) / 1000
}

function formatProject(input, library, maxSeconds) {
  if (!Array.isArray(input?.clips) || input.clips.length < 1 || input.clips.length > MAX_CLIPS) {
    throw new Error('Ajoute entre 1 et ' + MAX_CLIPS + ' clips au montage.')
  }
  if (!Object.hasOwn(ASPECTS, input.aspect)) throw new Error('Choisis un format d’image valide.')
  const clips = input.clips.map(clip => {
    const source = library.get(clip?.id)
    if (!source || source.kind === 'audio') throw new Error('Le clip sélectionné est introuvable.')
    const limit = source.kind === 'video' ? source.duration : MAX_PROJECT_SECONDS
    const start = numeric(clip.start, 0, limit)
    const end = numeric(clip.end, start + .099, limit + .001)
    return { source, start, seconds: Math.round((end - start) * 1000) / 1000, volume: numeric(clip.volume, 0, 100) }
  })
  const total = Math.round(clips.reduce((seconds, clip) => seconds + clip.seconds, 0) * 1000) / 1000
  if (total > maxSeconds) throw new Error('La durée maximale est de ' + maxSeconds + ' secondes.')
  let soundtrack
  if (input.soundtrack) {
    const source = library.get(input.soundtrack.id)
    if (source?.kind !== 'audio') throw new Error('La piste audio est introuvable.')
    soundtrack = {
      source, start: numeric(input.soundtrack.start, 0, Math.max(0, source.duration - .1)),
      offset: numeric(input.soundtrack.offset, 0, total - .1), volume: numeric(input.soundtrack.volume, 0, 100)
    }
  }
  let caption
  if (input.caption?.text?.trim()) {
    const start = numeric(input.caption.start, 0, total)
    const words = input.caption.text.trim().replace(/\s+/gu, ' ').slice(0, 80)
    const text = words.match(/.{1,28}(?:\s|$)|.{1,28}/gu).map(line => line.trim()).join('\n')
    caption = { text, start, end: numeric(input.caption.end, start + .099, total) }
  }
  return { clips, soundtrack, caption, aspect: input.aspect, total }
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
  let window, operation

  function handler(name, callback) {
    ipcMain.handle('editor-' + name, async (event, ...args) => {
      if (event.sender !== window?.webContents || event.senderFrame !== window.webContents.mainFrame || !canOpen()) {
        return { error: 'Cette action est indisponible.' }
      }
      try { return { value: await callback(...args) } } catch (error) { return { error: error.message } }
    })
  }

  handler('import', async kind => {
    if (library.size >= 48) throw new Error('La bibliothèque est pleine.')
    const kinds = kind === 'audio' ? ['audio'] : ['video', 'image']
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      properties: ['openFile'],
      filters: mediaFilters(kinds, kind === 'audio' ? 'Sons' : 'Vidéos et images')
    })
    if (canceled) return undefined
    const source = await localSource(filePaths[0], kinds)
    source.kind = FORMATS[source.type][0]
    if (source.kind !== 'image') {
      Object.assign(source, await inspectMedia(source, AbortSignal.timeout(15000)))
      if (source.duration < .1 || !(source.kind === 'audio' ? source.hasAudio : source.hasVideo)) {
        throw new Error('Impossible de lire la durée de ce média.')
      }
    }
    const id = randomUUID()
    library.set(id, source)
    return { id, url: pathToFileURL(source.file).href, kind: source.kind, name: source.name, duration: source.duration }
  })
  handler('render', async (input, mode) => {
    if (operation) throw new Error('Un export est déjà en cours.')
    const attach = mode === 'attach'
    const project = formatProject(input, library, attach ? 45 : MAX_PROJECT_SECONDS)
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
        onAttach(rendered, Math.max(1, Math.ceil(project.total)))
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
          width: 1180, height: 820, minWidth: 790, minHeight: 640, show: false,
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
      window?.destroy()
    }
  }
}

module.exports = { createEditor, discardRender, localSource, mediaFilters, renderTemporary }
