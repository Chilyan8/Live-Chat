const http = require('node:http')
const { randomUUID, randomBytes, timingSafeEqual } = require('node:crypto')
const { createReadStream, createWriteStream } = require('node:fs')
const fs = require('node:fs/promises')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { pipeline } = require('node:stream/promises')
const { WebSocket, WebSocketServer } = require('ws')
const { FORMATS, MAX_FILE, PUBLIC_ROOM_FILE_LIMIT, CHUNK_SIZE, DIRECT_LIMIT, MAX_DISPLAY_SECONDS, normalize, validMedia, videoSeconds } = require('./protocol')
const { openMediaLink, mediaUrl } = require('./media-link')
const { resolveTikTok } = require('./tiktok')
const { compareVersions } = require('./updates')
const { inspectMedia } = require('./video-render')
const { memberId, createRoomAccess } = require('./room-access')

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

async function startRelay({ key = newKey(), webhook = newKey(), port = 0, publicRoom = false, minimumVersion = () => null, moderation } = {}) {
  const access = moderation && await createRoomAccess(moderation)
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'potes-media-'))
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 })
  const shutdown = new AbortController()
  const clips = new Map()
  const links = new Map()
  const roomLimit = publicRoom ? PUBLIC_ROOM_FILE_LIMIT : MAX_FILE
  const clients = new Map()
  let bytes = 0
  let closed = false
  const outgoing = []
  const authors = new WeakMap()
  let ownerMember

  function authorize(id, send = false) {
    access?.check(id, { send, owner: !!id && id === ownerMember })
  }

  function send(socket, value) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value))
  }

  function eventFor(socket, event) {
    let adjusted = !socket.supportsVideoDuration && event.seconds > MAX_DISPLAY_SECONDS
      ? { ...event, seconds: MAX_DISPLAY_SECONDS, endsAt: event.startAt + MAX_DISPLAY_SECONDS * 1000 }
      : event
    if (socket.member && authors.get(event) === socket.member) adjusted = { ...adjusted, own: true }
    if (socket.supportsProfile || !adjusted.senderName) return adjusted
    const { senderName, senderAvatar, ...legacyEvent } = adjusted
    return legacyEvent
  }

  function prune(now) {
    while (outgoing[0]?.endsAt <= now) outgoing.shift()
    for (const file of clips.values()) {
      if (file.until <= now && !file.busy) discard(file).catch(() => {})
    }
    for (const [id, link] of links) {
      if (link.until <= now) links.delete(id)
    }
    for (const [ip, usage] of clients) {
      if (usage.until <= now) clients.delete(ip)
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

  function reserve(input, type, size, scope, member) {
    if (closed) throw issue(503, 'Le salon est fermé.')
    if (!Object.hasOwn(FORMATS, type)) throw issue(415, 'Format de média non reconnu.')
    if (!Number.isSafeInteger(size) || size < 1 || size > roomLimit) {
      throw issue(413, publicRoom ? 'Le salon public accepte les fichiers jusqu’à 100 Mo.' : 'Le fichier doit faire entre 1 octet et 2 Go.')
    }
    prune(Date.now())
    if ([...clips.values()].filter(file => !file.event).length >= 4 || bytes + size > 4 * roomLimit) {
      throw issue(429, 'Trop de médias en attente. Réessaie dans quelques secondes.')
    }
    const id = randomUUID()
    const file = {
      id, path: path.join(directory, id), type, scope, member, options: input || {},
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
    if (FORMATS[file.type][0] === 'video' && file.duration === undefined) {
      const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(12000)])
      const details = await inspectMedia({ file: file.path, type: file.type }, signal).catch(() => null)
      if (!details?.hasVideo || !details.duration) throw issue(415, 'Impossible de déterminer la durée de cette vidéo.')
      file.duration = details.duration
    }
    return publish(file.options, file, undefined, file.member)
  }

  async function publishStream(input, type, source, size, limit = MAX_FILE, member) {
    if (size !== undefined && size > limit) throw issue(413, 'Fichier trop volumineux pour cet envoi.')
    const file = reserve(input, type, size ?? limit, undefined, member)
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

  async function completeLink(link, input, url) {
    let response
    try {
      const tiktok = await resolveTikTok(url, shutdown.signal)
      let result
      if (tiktok) {
        result = publish(input, undefined, tiktok, link.member)
      } else {
        const source = await openMediaLink(url, { signal: shutdown.signal })
        response = source.response
        result = await publishStream(input, source.type, response, source.size, roomLimit, link.member)
      }
      link.result = { id: result.id, startAt: result.startAt, endsAt: result.endsAt }
    } catch (error) {
      link.error = error.status ? error.message : 'Le site n’a pas fourni le média. Vérifie que le lien est accessible.'
    } finally {
      response?.destroy()
      link.until = Date.now() + 60_000
    }
  }

  function startLink(input, scope, member) {
    const url = mediaUrl(input?.url).href
    prune(Date.now())
    if (links.size >= 24 || [...links.values()].filter(link => !link.result && !link.error).length >= 3) {
      throw issue(429, 'Trop de liens sont en cours de récupération.')
    }
    const id = randomUUID()
    const link = { scope, member, until: Infinity }
    links.set(id, link)
    void completeLink(link, input.options || {}, url)
    return { id }
  }

  function linkStatus(id, scope, member) {
    const link = links.get(id)
    if (!link || link.member !== member || link.scope !== scope || link.until <= Date.now()) throw issue(404, 'Le transfert a expiré.')
    if (link.error) throw issue(422, link.error)
    return link.result || { pending: true }
  }

  function limitPublicSends(request) {
    const now = Date.now()
    const ip = (request.headers['x-forwarded-for']?.split(',').at(-1).trim() || request.socket.remoteAddress).slice(0, 64)
    let usage = clients.get(ip)
    if (!usage || usage.until <= now) {
      prune(now)
      if (clients.size >= 1000) throw issue(429, 'Le salon public reçoit trop de messages.')
      usage = { count: 0, until: now + 60_000 }
      clients.set(ip, usage)
    }
    if (++usage.count > 8) throw issue(429, 'Attends un peu avant de renvoyer dans le salon public.')
  }

  function publish(input, file, tiktok, member) {
    if (closed) throw issue(503, 'Le salon est fermé.')
    if (member) authorize(member, true)
    const options = normalize(input)
    if (file?.duration) options.seconds = videoSeconds(input.seconds, file.duration)
    if (tiktok) {
      const duration = input.tiktokId === tiktok.id && Number.isFinite(input.tiktokDuration) && input.tiktokDuration > 0
        ? input.tiktokDuration : MAX_DISPLAY_SECONDS
      options.seconds = videoSeconds(input.seconds, duration)
    }
    if (!file && !tiktok && !options.text) throw issue(400, 'Ajoute un texte ou un fichier.')
    const now = Date.now()
    prune(now)
    if (outgoing.length >= 5) throw issue(429, 'La file est pleine. Réessaie dans quelques secondes.')
    const smallImage = publicRoom && file?.type.startsWith('image/') && file.size <= 1024 * 1024
    const preparation = tiktok ? 3200 : smallImage ? 600 : file ? 1800 : 450
    const startAt = Math.max(now + preparation, (outgoing.at(-1)?.endsAt || 0) + 180)
    const event = {
      ...options,
      id: file?.id || randomUUID(),
      startAt,
      endsAt: startAt + Math.round(options.seconds * 1000),
      kind: tiktok ? 'tiktok' : file ? FORMATS[file.type][0] : 'text',
      fileSize: file?.size,
      tiktok
    }
    if (file) {
      file.event = event
      file.until = event.endsAt + 30_000
    }
    outgoing.push(event)
    authors.set(event, member)
    for (const socket of sockets.clients) send(socket, { event: eventFor(socket, event) })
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

  async function upload(request, url, scope, id, member) {
    if (!id && request.method === 'POST') {
      const { options, type, size } = JSON.parse((await readBody(request, 8192)).toString())
      const file = reserve(options || {}, type, size, scope, member)
      return { id: file.id, offset: file.offset }
    }
    const file = clips.get(id)
    if (!file || file.member !== member || file.scope !== scope || file.removing || file.until < Date.now()) {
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
    if (!request.url.startsWith('/')) return response.writeHead(400).end()
    const url = new URL('http://127.0.0.1' + request.url)
    const json = (status, data) => response.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'
    }).end(JSON.stringify(data))
    if (request.method === 'GET' && url.pathname === '/health') return json(200, { ok: true })
    const member = memberId(request.headers['x-live-chat-device'])
    if (url.pathname === '/admin' && access) {
      if (!allowed(request, key)) return json(401, { error: 'Code du salon invalide.' })
      const proof = request.headers['x-live-chat-owner']
      const rights = access.role(member, proof)
      if (!member || !rights) return json(403, { error: 'Accès admin requis.' })
      if (rights === 'owner') ownerMember = member
      try {
        if (request.method === 'POST') {
          const input = JSON.parse((await readBody(request, 4096)).toString())
          if (input?.target === ownerMember) throw issue(403, 'Le propriétaire est protégé.')
          const { action, target, reason } = await access.change(member, proof, input)
          for (const client of sockets.clients) {
            if (client.member === target && (action === 'ban' || action === 'kick')) {
              if (action === 'ban') send(client, { moderation: { kind: 'ban', reason } })
              client.close(action === 'ban' ? 4003 : 4008, action === 'ban' ? 'Accès banni' : 'Expulsé du salon')
              continue
            }
            if (action === 'restrict') {
              try { authorize(client.member) } catch { client.close(4003, 'Accès sur approbation'); continue }
            }
            sendAccess(client)
          }
        } else if (request.method !== 'GET') return json(405, { error: 'Méthode non autorisée.' })
        const online = new Set([...sockets.clients].filter(client => client.readyState === WebSocket.OPEN).map(client => client.member))
        return json(200, { ...access.snapshot(online), rights, self: member, owner: ownerMember })
      } catch (error) {
        return json(error.status || 400, { error: error.status ? error.message : 'Action admin non enregistrée.' })
      }
    }
    const stopId = /^\/broadcast\/shows\/([a-f0-9-]{36})$/.exec(url.pathname)?.[1]
    if (stopId && request.method === 'DELETE') {
      if (!allowed(request, key)) return json(401, { error: 'Code du salon invalide.' })
      const index = outgoing.findIndex(event => event.id === stopId)
      if (index < 0) return json(200, { id: stopId })
      if (!member || authors.get(outgoing[index]) !== member) return json(403, { error: 'Seul l’expéditeur peut arrêter cet envoi.' })
      outgoing.splice(index, 1)
      const file = clips.get(stopId)
      if (file) file.until = Date.now()
      for (const client of sockets.clients) send(client, { stopped: stopId })
      return json(200, { id: stopId })
    }
    const match = /^\/media\/([a-f0-9-]{36})$/.exec(url.pathname)
    if (match && ['GET', 'HEAD'].includes(request.method)) {
      const file = clips.get(match[1])
      return file?.event && !file.removing && file.until > Date.now()
        ? media(request, response, file)
        : json(404, { error: 'Média expiré.' })
    }
    const endpoint = /^\/(broadcast|webhook)(?:\/(uploads|links)(?:\/([a-f0-9-]{36}))?)?$/.exec(url.pathname)
    if (!endpoint) return json(404, { error: 'Page introuvable.' })
    const [, scope, action, id] = endpoint
    const secret = scope === 'broadcast' ? key : webhook
    if (!allowed(request, secret)) return json(401, { error: 'Code du salon invalide.' })
    const sender = scope === 'broadcast' ? member : null
    try {
      if (scope === 'broadcast') authorize(sender, true)
      if (publicRoom && request.method === 'POST' && !id) limitPublicSends(request)
      if (action === 'uploads') return json(request.method === 'POST' ? 201 : 200, await upload(request, url, scope, id, sender))
      if (action === 'links') {
        if (id && request.method === 'GET') return json(200, linkStatus(id, scope, sender))
        if (!id && request.method === 'POST') {
          return json(202, startLink(JSON.parse((await readBody(request, 8192)).toString()), scope, sender))
        }
        return json(405, { error: 'Méthode non autorisée.' })
      }
      if (request.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
      const type = (request.headers['content-type'] || '').split(';')[0]
      const result = type === 'application/json'
        ? publish(JSON.parse((await readBody(request, 8192)).toString('utf8')) || {}, undefined, undefined, sender)
        : await publishStream({
          ...Object.fromEntries(url.searchParams), senderAvatar: request.headers['x-live-chat-avatar']
        }, type, request,
          request.headers['content-length'] === undefined ? undefined : Number(request.headers['content-length']), DIRECT_LIMIT, sender)
      return json(201, { id: result.id, startAt: result.startAt, endsAt: result.endsAt })
    } catch (error) {
      if (error.code === 'ENOSPC') return json(507, { error: 'Le PC hôte n’a plus assez de place sur son disque.' })
      return json(error.status || 400, { error: error.status ? error.message : 'Envoi invalide.' })
    }
  })

  function roster() {
    const members = [...sockets.clients].filter(client => client.readyState === WebSocket.OPEN)
      .map(client => client.memberName || null)
    for (const socket of sockets.clients) send(socket, { count: members.length, members })
  }

  function requiresUpdate(version, minimum) {
    return !!minimum && !(compareVersions(version, minimum) >= 0)
  }

  function sendAccess(client) {
    if (!access) return
    const muteReason = access.muteReason(client.member)
    send(client, { permission: { admin: !!access.role(client.member), muted: muteReason !== undefined, muteReason } })
  }

  server.on('upgrade', (request, socket, head) => {
    if (request.url !== '/events' || !allowed(request, key) || sockets.clients.size >= 24) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    const version = request.headers['x-live-chat-version']
    const minimum = minimumVersion()
    if (requiresUpdate(version, minimum)) {
      socket.end('HTTP/1.1 426 Upgrade Required\r\nX-Live-Chat-Minimum-Version: ' + minimum + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    const member = memberId(request.headers['x-live-chat-device'])
    const name = normalize({ senderName: Buffer.from((request.headers['x-live-chat-name'] || '').slice(0, 144), 'base64url').toString() }).senderName
    access?.observe(member, name)
    try { authorize(member) } catch (error) {
      const ban = typeof error.banReason === 'string'
        ? 'X-Live-Chat-Banned: 1\r\nX-Live-Chat-Ban-Reason: ' + Buffer.from(error.banReason).toString('base64url') + '\r\n'
        : ''
      socket.end('HTTP/1.1 403 Forbidden\r\nX-Live-Chat-Restricted: 1\r\n' + ban + 'Connection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    sockets.handleUpgrade(request, socket, head, client => {
      client.member = member
      client.memberName = name
      client.version = version
      client.supportsProfile = compareVersions(version, '1.4.3') >= 0
      client.supportsVideoDuration = compareVersions(version, '1.6.2') >= 0
      client.on('error', () => {})
      client.alive = true
      client.on('pong', () => { client.alive = true })
      client.on('close', roster)
      client.on('message', raw => {
        let update
        try { update = JSON.parse(raw.toString()) } catch { return }
        if (update?.type !== 'profile') return
        const name = normalize({ senderName: update.name }).senderName
        if (name === client.memberName) return
        client.memberName = name
        access?.observe(member, name)
        roster()
      })
      prune(Date.now())
      send(client, { now: Date.now(), controls: true, pending: outgoing.map(event => eventFor(client, event)) })
      sendAccess(client)
      roster()
    })
  })
  const heartbeat = setInterval(() => {
    prune(Date.now())
    const minimum = minimumVersion()
    for (const socket of sockets.clients) {
      if (requiresUpdate(socket.version, minimum)) {
        socket.close(4009, 'Mise à jour requise.')
        continue
      }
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
