const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { makeWallpaper } = require('./video-render')

const WALLPAPER_SCHEME = 'live-chat-wallpaper'
const presets = new Map([
  ['itachi', 'Itachi ANBU · Pleine lune'],
  ['misa', 'Misa Amane · Death Note'],
  ['shinigami', 'Shinigami · Clair de lune'],
  ['unohana', 'Unohana · Bankai'],
  ['falling', 'Spider-Verse · Chute néon']
])
const presetDirectory = process.resourcesPath && !process.defaultApp
  ? path.join(process.resourcesPath, 'animated')
  : path.join(__dirname, 'visuals', 'animated')
const defaultWallpaper = presets.keys().next().value
const wallpaperId = value => presets.has(value) || value === 'custom' ? value : defaultWallpaper
const customId = /^custom-[a-f0-9-]{36}$/
const customVideo = /^custom-[a-f0-9-]{36}\.mp4$/

function createWallpapers(userData) {
  const directory = () => path.join(userData(), 'wallpaper')
  const manifest = () => path.join(directory(), 'custom.json')
  const customFile = id => path.join(directory(), id + '.mp4')
  let custom

  async function load() {
    const data = await fs.readFile(manifest(), 'utf8').then(JSON.parse).catch(() => null)
    if (typeof data?.id === 'string' && customId.test(data.id) && typeof data.name === 'string') {
      const file = await fs.stat(customFile(data.id)).catch(() => null)
      if (file?.isFile() && file.size > 0) custom = data
    }
    const managed = await fs.readdir(directory()).catch(() => [])
    for (const name of managed) {
      if (customVideo.test(name) && name !== custom?.id + '.mp4') {
        await fs.rm(path.join(directory(), name), { force: true }).catch(() => {})
      }
    }
  }

  function describe(id) {
    const selected = id === 'custom' && !custom ? defaultWallpaper : wallpaperId(id)
    const mediaId = selected === 'custom' ? custom.id : selected
    return {
      choices: [...presets, ...(custom ? [['custom', custom.name]] : [])],
      selected,
      hdUrl: presets.has(selected) ? WALLPAPER_SCHEME + '://media/' + selected + '-hd' : null,
      url: WALLPAPER_SCHEME + '://media/' + mediaId
    }
  }

  function fileFor(id) {
    if (presets.has(id.replace(/-hd$/, ''))) return path.join(presetDirectory, id + '.mp4')
    if (custom?.id === id) return customFile(id)
  }

  async function importVideo(source, signal) {
    await fs.mkdir(directory(), { recursive: true })
    const id = 'custom-' + randomUUID()
    const output = customFile(id)
    const temporary = manifest() + '.tmp'
    const current = { id, name: path.parse(source.name).name.slice(0, 100) || 'Fond personnalisé' }
    let committed = false
    try {
      await makeWallpaper(source, output, signal)
      signal?.throwIfAborted()
      await fs.writeFile(temporary, JSON.stringify(current), { mode: 0o600 })
      await fs.rename(temporary, manifest())
      const previous = custom
      custom = current
      committed = true
      if (previous) void fs.rm(customFile(previous.id), { force: true }).catch(() => {})
    } finally {
      if (!committed) {
        await fs.rm(output, { force: true }).catch(() => {})
        await fs.rm(temporary, { force: true }).catch(() => {})
      }
    }
  }

  return { load, describe, fileFor, importVideo }
}

module.exports = { WALLPAPER_SCHEME, wallpaperId, createWallpapers }
