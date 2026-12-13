const http = require('node:http')
const { randomUUID, randomBytes, timingSafeEqual } = require('node:crypto')
const { createReadStream, createWriteStream } = require('node:fs')
const fs = require('node:fs/promises')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { pipeline } = require('node:stream/promises')
const { WebSocket, WebSocketServer } = require('ws')
const { FORMATS, MAX_FILE, CHUNK_SIZE, DIRECT_LIMIT, normalize, validMedia } = require('./protocol')

const newKey = () => randomBytes(24).toString('base64url')
const allowed = (request, key) => {
  const actual = Buffer.from(request.headers.authorization || '')
  const expected = Buffer.from('Bearer ' + key)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

function issue(status, message) {
  return Object.assign(new Error(message), { status })
}

function readBody(request, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    request.on('data', chunk => {
      size += chunk.length
      if (size <= limit) chunks.push(chunk)
      else reject(issue(413, 'Le fichier dépasse la limite autorisée.'))
    })
    request.on('error', reject)
    request.on('end', () => resolve(Buffer.concat(chunks)))
  })
}

async function startRelay({ key = newKey(), webhook = newKey(), port = 0 } = {}) {
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'potes-media-'))
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 })
  const shutdown = new AbortController()
  const clips = new Map()
  let bytes = 0
  let closed = false
  const outgoing = []

  function send(socket, value) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value))
  }

  function prune(now) {
    while (outgoing[0]?.endsAt <= now) outgoing.shift()
    for (const file of clips.values()) {
      if (file.until <= now && !file.busy) discard(file).catch(() => {})
    }
  }

  async function discard(file) {
    if (file.busy || file.removing || !clips.has(file.id)) return
    file.removing = true
    try {
      await fs.rm(file.path, { force: true })
      if (clips.delete(file.id)) bytes -= file.reserved
    } finally {
      file.removing = false
    }
  }

  function reserve(input, type, size, scope) {
    if (closed) throw issue(503, 'Le salon est fermé.')
    if (!Object.hasOwn(FORMATS, type)) throw issue(415, 'Format de média non reconnu.')
    if (!Number.isSafeInteger(size) || size < 1 || size > MAX_FILE) {
      throw issue(413, 'Le fichier doit faire entre 1 octet et 2 Go.')
    }
    prune(Date.now())
    if ([...clips.values()].filter(file => !file.event).length >= 4 || bytes + size > 4 * MAX_FILE) {
      throw issue(429, 'Trop de médias en attente. Réessaie dans quelques secondes.')
    }
    const id = randomUUID()
    const file = {
      id, path: path.join(directory, id), type, scope, options: normalize(input),
      size, reserved: size, offset: 0, until: Date.now() + 10 * 60_000
    }
    clips.set(id, file)
    bytes += size
    return file
  }

  async function append(file, source, limit) {
    const offset = file.offset
    let length = 0
    await pipeline(source, async function* (chunks) {
      for await (const chunk of chunks) {
        length += chunk.length
        if (length > limit) throw issue(413, 'Le fichier dépasse la limite autorisée.')
        yield chunk
      }
    }, createWriteStream(file.path, { flags: offset ? 'r+' : 'w', start: offset }), { signal: shutdown.signal })
    return length
  }

  async function commit(file) {
    if (file.event) return file.event
    if (!file.offset || file.offset !== file.size) throw issue(409, 'Le transfert est incomplet.')
    const handle = await fs.open(file.path, 'r')
    const prefix = Buffer.alloc(12)
    let bytesRead
    try {
      ({ bytesRead } = await handle.read(prefix, 0, prefix.length, 0))
    } finally {
      await handle.close()
    }
    if (!validMedia(file.type, prefix.subarray(0, bytesRead))) throw issue(415, 'Format de média non reconnu.')
    return publish(file.options, file)
  }

  async function publishStream(input, type, source, size, limit = MAX_FILE) {
    if (size !== undefined && size > limit) throw issue(413, 'Fichier trop volumineux pour cet envoi.')
    const file = reserve(input, type, size ?? limit)
    file.busy = true
    try {
      file.offset = await append(file, source, file.size)
      if (size === undefined) {
        bytes -= file.reserved - file.offset
        file.size = file.reserved = file.offset
      }
      return await commit(file)
    } finally {
      file.busy = false
      if (!file.event) discard(file).catch(() => { file.until = 0 })
    }
  }

  function publish(input, file) {
    if (closed) throw issue(503, 'Le salon est fermé.')
    const options = normalize(input)
    if (!file && !options.text) throw issue(400, 'Ajoute un texte ou un fichier.')
    const now = Date.now()
    prune(now)
    if (outgoing.length >= 5) throw issue(429, 'La file est pleine. Réessaie dans quelques secondes.')
    const startAt = Math.max(now + (file ? 1800 : 450), (outgoing.at(-1)?.endsAt || 0) + 180)
    const event = {
      ...options,
      id: file?.id || randomUUID(),
      startAt,
      endsAt: startAt + options.seconds * 1000,
      kind: file ? FORMATS[file.type][0] : 'text',
      fileSize: file?.size
    }
    if (file) {
      file.event = event
      file.until = event.endsAt + 30_000
    }
    outgoing.push(event)
    for (const socket of sockets.clients) send(socket, { event })
    return event
  }

  function media(request, response, file) {
    const { size, type } = file
    const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=60' }
    let start = 0
    let end = size - 1
    if (request.headers.range) {
      const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range)
      start = range?.[1] ? Number(range[1]) : Math.max(0, size - Number(range?.[2]))
      if (range?.[1] && range[2]) end = Math.min(Number(range[2]), end)
      if (!range || !(start >= 0 && start <= end)) {
        response.writeHead(416, { 'Content-Range': 'bytes */' + size }).end()
        return
      }
      headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size
    }
    headers['Content-Length'] = end - start + 1
    response.writeHead(request.headers.range ? 206 : 200, headers)
    if (request.method === 'HEAD') response.end()
    else pipeline(createReadStream(file.path, { start, end }), response).catch(() => {})
  }

  async function upload(request, url, scope, id) {
    if (!id && request.method === 'POST') {
      const { options, type, size } = JSON.parse((await readBody(request, 8192)).toString())
      const file = reserve(options || {}, type, size, scope)
      return { id: file.id, offset: file.offset }
    }
    const file = clips.get(id)
    if (!file || file.scope !== scope || file.removing || file.until < Date.now()) {
      throw issue(404, 'Le transfert a expiré.')
    }
    if (file.busy) throw issue(409, 'Une partie du fichier est déjà en cours de transfert.')
    if (request.method === 'DELETE') {
      if (!file.event) await discard(file)
      return {}
    }
    file.busy = true
    try {
      if (request.method === 'POST') return await commit(file)
      if (request.method !== 'PUT' || file.event) throw issue(405, 'Action indisponible pour ce transfert.')
      const offset = Number(url.searchParams.get('offset'))
      const length = Number(request.headers['content-length'])
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) ||
          length <= 0 || length > CHUNK_SIZE || offset + length > file.size) {
        throw issue(400, 'Partie du fichier invalide.')
      }
      if (offset > file.offset || (offset < file.offset && offset + length !== file.offset)) {
        throw issue(409, 'Parties du fichier reçues dans le désordre.')
      }
      if (offset === file.offset) {
        if (await append(file, request, length) !== length) throw issue(400, 'Partie du fichier incomplète.')
        file.offset += length
      } else {
        request.resume()
      }
      file.until = Date.now() + 10 * 60_000
      return { id: file.id, offset: file.offset }
    } finally {
      file.busy = false
    }
  }

  const server = http.createServer({ requestTimeout: 45_000, headersTimeout: 10_000 }, async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff')
    const url = new URL('http://127.0.0.1' + request.url)
    const json = (status, data) => response.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'
    }).end(JSON.stringify(data))
    if (request.method === 'GET' && url.pathname === '/health') return json(200, { ok: true })
    const match = /^\/media\/([a-f0-9-]{36})$/.exec(url.pathname)
    if (match && ['GET', 'HEAD'].includes(request.method)) {
      const file = clips.get(match[1])
      return file?.event && !file.removing && file.until > Date.now()
        ? media(request, response, file)
        : json(404, { error: 'Média expiré.' })
    }
    const endpoint = /^\/(broadcast|webhook)(\/uploads(?:\/([a-f0-9-]{36}))?)?$/.exec(url.pathname)
    if (!endpoint) return json(404, { error: 'Page introuvable.' })
    const [, scope, uploads, id] = endpoint
    const secret = scope === 'broadcast' ? key : webhook
    if (!allowed(request, secret)) return json(401, { error: 'Code du salon invalide.' })
    try {
      if (uploads) return json(request.method === 'POST' ? 201 : 200, await upload(request, url, scope, id))
      if (request.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
      const type = (request.headers['content-type'] || '').split(';')[0]
      const result = type === 'application/json'
        ? publish(JSON.parse((await readBody(request, 8192)).toString('utf8')) || {})
        : await publishStream(Object.fromEntries(url.searchParams), type, request,
          request.headers['content-length'] === undefined ? undefined : Number(request.headers['content-length']), DIRECT_LIMIT)
      return json(201, { id: result.id, startAt: result.startAt })
    } catch (error) {
      if (error.code === 'ENOSPC') return json(507, { error: 'Le PC hôte n’a plus assez de place sur son disque.' })
      return json(error.status || 400, { error: error.status ? error.message : 'Envoi invalide.' })
    }
  })

  function roster() {
    for (const socket of sockets.clients) send(socket, { count: sockets.clients.size })
  }

  server.on('upgrade', (request, socket, head) => {
    if (request.url !== '/events' || !allowed(request, key) || sockets.clients.size >= 24) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    sockets.handleUpgrade(request, socket, head, client => {
      client.on('error', () => {})
      client.alive = true
      client.on('pong', () => { client.alive = true })
      client.on('close', roster)
      prune(Date.now())
      send(client, { now: Date.now(), pending: outgoing })
      roster()
    })
  })
  const heartbeat = setInterval(() => {
    prune(Date.now())
    for (const socket of sockets.clients) {
      if (!socket.alive) {
        socket.terminate()
        continue
      }
      socket.alive = false
      socket.ping()
    }
  }, 15_000)

  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', resolve)
    })
  } catch (error) {
    clearInterval(heartbeat)
    await fs.rm(directory, { recursive: true, force: true }).catch(() => {})
    throw error
  }

  return {
    origin: 'http://127.0.0.1:' + server.address().port,
    key, webhook, publish, publishStream,
    close() {
      if (closed) return
      closed = true
      shutdown.abort()
      clearInterval(heartbeat)
      for (const socket of sockets.clients) socket.terminate()
      sockets.close()
      server.close(() => {
        fs.rm(directory, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
      })
      server.closeAllConnections()
    }
  }
}

module.exports = { startRelay }
