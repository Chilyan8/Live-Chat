const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { localSource } = require('./editor-window')
const { inspectMedia } = require('./video-render')
const { localMediaType } = require('./local-formats')

const isId = id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)
const clean = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : ''

function createQuickMedia(userData) {
  const folder = () => path.join(userData(), 'quick-media')
  const active = new Set()
  let editing = false

  async function get(id) {
    if (!isId(id)) throw new Error('Clip introuvable.')
    const directory = path.join(folder(), id)
    const data = await fs.readFile(path.join(directory, 'info.json'), 'utf8').then(JSON.parse).catch(() => null)
    const extension = path.extname(data?.name || '').toLowerCase()
    if (!/^\.[a-z0-9]+$/.test(extension) || localMediaType(extension) !== data?.type) {
      throw new Error('Clip introuvable.')
    }
    return { ...data, id, file: path.join(directory, 'media' + extension) }
  }

  async function list() {
    const entries = await fs.readdir(folder(), { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    const items = await Promise.all(entries.filter(entry => entry.isDirectory() && isId(entry.name))
      .map(entry => get(entry.name).catch(() => null)))
    return items.filter(Boolean).sort((a, b) => a.created - b.created || a.name.localeCompare(b.name))
      .map(({ id, name, kind, duration, label, folder, shortcut }) => ({ id, name, kind, duration, label, folder, shortcut }))
  }

  async function edit(action) {
    if (editing) throw new Error('La collection est déjà en cours de modification.')
    editing = true
    try { return await action() } finally { editing = false }
  }

  async function listFolders() {
    const saved = await fs.readFile(path.join(folder(), 'folders.json'), 'utf8').then(JSON.parse).catch(error => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    return [...new Set([...saved, ...(await list()).map(item => item.folder)].filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'fr'))
  }

  function createFolder(input) {
    return edit(async () => {
      const name = clean(input, 50)
      if (!name) throw new Error('Choisis un nom de dossier.')
      const folders = await listFolders()
      if (folders.some(folder => folder.toLocaleLowerCase('fr') === name.toLocaleLowerCase('fr'))) {
        throw new Error('Ce dossier existe déjà.')
      }
      await fs.mkdir(folder(), { recursive: true })
      const target = path.join(folder(), 'folders.json')
      const temporary = target + '.tmp'
      folders.push(name)
      await fs.writeFile(temporary, JSON.stringify(folders))
      await fs.rename(temporary, target)
      return { name, folders: await listFolders() }
    })
  }

  function importFiles(files, destination) {
    return edit(async () => {
      await fs.mkdir(folder(), { recursive: true })
      const nameOfFolder = clean(destination, 50)
      let added = 0
      let skipped = 0
      for (const file of new Set(files)) {
        const id = randomUUID()
        const staging = path.join(folder(), '.' + id)
        try {
          const source = await localSource(file, ['video', 'audio'])
          const extension = path.extname(source.name).toLowerCase()
          await fs.mkdir(staging)
          const copy = path.join(staging, 'media' + extension)
          await fs.copyFile(file, copy)
          const details = await inspectMedia({ ...source, file: copy }, AbortSignal.timeout(15000))
          if (source.kind === 'video' ? !details.hasVideo || !details.duration : !details.hasAudio) {
            throw new Error('Média illisible.')
          }
          const { name, kind, type, size } = source
          await fs.writeFile(path.join(staging, 'info.json'), JSON.stringify({
            name, kind, type, size, duration: details.duration, hasAudio: details.hasAudio, created: Date.now(),
            folder: nameOfFolder
          }))
          await fs.rename(staging, path.join(folder(), id))
          added++
        } catch {
          skipped++
        } finally { await fs.rm(staging, { recursive: true, force: true }).catch(() => {}) }
      }
      return { added, skipped, items: await list() }
    })
  }

  function remove(id) {
    return edit(async () => {
      const source = await get(id)
      if (active.has(id)) throw new Error('Ce clip est en cours d’envoi.')
      const retired = path.join(folder(), '.' + id)
      await fs.rename(path.dirname(source.file), retired)
      await fs.rm(retired, { recursive: true, force: true })
      return list()
    })
  }

  async function withSource(id, action) {
    if (editing || active.has(id)) throw new Error('Ce clip est déjà en cours de traitement.')
    active.add(id)
    try { return await action(await get(id)) } finally { active.delete(id) }
  }

  function update(id, input) {
    return edit(async () => {
      const { file, id: _id, ...data } = await get(id)
      const label = clean(input?.label, 80)
      const folder = clean(input?.folder, 50)
      const shortcut = clean(input?.shortcut, 35)
      const target = path.join(path.dirname(file), 'info.json')
      const temporary = target + '.tmp'
      await fs.writeFile(temporary, JSON.stringify({ ...data, label, folder, shortcut }))
      await fs.rename(temporary, target)
      return list()
    })
  }

  return { list, listFolders, createFolder, importFiles, remove, withSource, update }
}

module.exports = { createQuickMedia }
