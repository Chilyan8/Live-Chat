// Electron treats .asar paths as virtual archives. The installer writes their raw bytes.
const { promises: fs, createWriteStream } = process.versions.electron ? require('original-fs') : require('node:fs')
const { createHash } = require('node:crypto')
const path = require('node:path')
const { pipeline } = require('node:stream/promises')
const yauzl = require('yauzl')
const { compareVersions, stableVersion, MAX_UPDATE_BYTES } = require('./updates')

const ROOT_ENTRY = 'Live-Chat-win32-x64/'
const COMPLETE = 'live-chat-install.json'
const MAX_EXTRACTED_BYTES = 1_300_000_000

async function getArchive(url, signal) {
  const allowedHosts = ['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']
  let destination = new URL(url)
  for (let attempt = 0; attempt < 4; attempt++) {
    if (destination.protocol !== 'https:' || !allowedHosts.includes(destination.hostname) ||
        destination.port || destination.username || destination.password) throw new Error('Adresse de téléchargement invalide.')
    const response = await fetch(destination, { redirect: 'manual', signal })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel()
      destination = new URL(response.headers.get('location') || '', destination)
    } else {
      return response
    }
  }
  throw new Error('Le téléchargement comporte trop de redirections.')
}

async function download(update, file, signal, progress, request) {
  const response = await request(update.assetUrl, signal)
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error('Impossible de télécharger la mise à jour.')
  }
  const hash = createHash('sha256')
  let downloaded = 0
  let lastPercent = -1
  await pipeline(response.body, async function* (chunks) {
    for await (const chunk of chunks) {
      downloaded += chunk.length
      if (downloaded > update.size) throw new Error('Taille de la mise à jour invalide.')
      hash.update(chunk)
      const percent = Math.floor(downloaded * 100 / update.size)
      if (percent !== lastPercent) {
        lastPercent = percent
        progress(percent)
      }
      yield chunk
    }
  }, createWriteStream(file, { flags: 'wx' }), { signal })
  if (downloaded !== update.size || 'sha256:' + hash.digest('hex') !== update.digest) {
    throw new Error('La vérification du fichier téléchargé a échoué.')
  }
}

function archivePath(entry) {
  const filename = entry.fileName
  if (filename === ROOT_ENTRY) return null
  if (!filename.startsWith(ROOT_ENTRY)) throw new Error('Dossier inattendu dans la mise à jour.')
  const names = filename.slice(ROOT_ENTRY.length).replace(/\/$/, '').split('/')
  const invalid = names.some(name =>
    !name || /[<>:"\\|?*\u0000-\u001f]|[. ]$/.test(name) ||
    /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)
  )
  const fileType = (entry.externalFileAttributes >>> 16) & 0xf000
  if (invalid || (fileType && fileType !== 0x4000 && fileType !== 0x8000)) {
    throw new Error('Fichier invalide dans la mise à jour.')
  }
  return names
}

async function extract(file, directory, signal) {
  const archive = await yauzl.openPromise(file, { lazyEntries: true, strictFileNames: true })
  if (archive.entryCount > 3000) {
    archive.close()
    throw new Error('La mise à jour contient trop de fichiers.')
  }
  let expanded = 0
  const names = new Set()
  try {
    for await (const entry of archive.eachEntry()) {
      signal.throwIfAborted()
      const relative = archivePath(entry)
      if (!relative) continue
      const identity = relative.join('/').toLowerCase()
      expanded += entry.uncompressedSize
      if (expanded > MAX_EXTRACTED_BYTES || names.has(identity)) throw new Error('Archive de mise à jour invalide.')
      names.add(identity)
      const destination = path.join(directory, ...relative)
      if (entry.fileName.endsWith('/')) {
        await fs.mkdir(destination, { recursive: true })
      } else {
        await fs.mkdir(path.dirname(destination), { recursive: true })
        await pipeline(await archive.openReadStreamPromise(entry), createWriteStream(destination, { flags: 'wx' }), { signal })
      }
    }
  } finally {
    archive.close()
  }
}

async function executable(directory) {
  const exe = path.join(directory, 'Live-Chat.exe')
  for (const file of [exe, path.join(directory, 'resources', 'app.asar'), path.join(directory, 'resources', 'cloudflared.exe')]) {
    if (!(await fs.lstat(file)).isFile()) throw new Error('La mise à jour ne contient pas une application complète.')
  }
  return exe
}

async function installedUpdate(root, version, digest) {
  if (!stableVersion(version) || version.startsWith('v')) return null
  const directory = path.join(root, version)
  try {
    if (!(await fs.lstat(directory)).isDirectory()) return null
    const marker = JSON.parse(await fs.readFile(path.join(directory, COMPLETE), 'utf8'))
    if (marker.version !== version || !/^sha256:[a-f0-9]{64}$/.test(marker.digest) ||
        (digest && marker.digest !== digest)) return null
    return await executable(directory)
  } catch {
    return null
  }
}

async function newestInstallation(root, currentVersion) {
  const entries = await fs.readdir(root).catch(() => [])
  const newer = entries.filter(version => compareVersions(version, currentVersion) === 1)
  newer.sort((first, second) => compareVersions(second, first))
  for (const version of newer) {
    const exe = await installedUpdate(root, version)
    if (exe) return { version, exe }
  }
  return null
}

async function installUpdate(root, update, { signal, progress, request = getArchive }) {
  if (!stableVersion(update.version) || update.version.startsWith('v') ||
      !Number.isSafeInteger(update.size) || update.size < 1 || update.size > MAX_UPDATE_BYTES ||
      !/^sha256:[a-f0-9]{64}$/.test(update.digest)) throw new Error('Informations de mise à jour invalides.')
  root = path.resolve(root)
  const previous = await installedUpdate(root, update.version, update.digest)
  if (previous) return previous
  await fs.mkdir(root, { recursive: true })
  const staging = await fs.mkdtemp(path.join(root, '.download-'))
  const archive = path.join(staging, 'release.zip')
  const payload = path.join(staging, 'app')
  try {
    await download(update, archive, signal, progress, request)
    progress(null)
    await extract(archive, payload, signal)
    await executable(payload)
    await fs.writeFile(path.join(payload, COMPLETE), JSON.stringify({ version: update.version, digest: update.digest }), { flag: 'wx' })
    const target = path.join(root, update.version)
    await fs.rename(payload, target)
    return executable(target)
  } finally {
    if (path.dirname(staging) === root && path.basename(staging).startsWith('.download-')) {
      await fs.rm(staging, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
    }
  }
}

module.exports = { installUpdate, newestInstallation }
