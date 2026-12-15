const fs = require('node:fs/promises')
const { setTimeout: delay } = require('node:timers/promises')
const { MAX_FILE, CHUNK_SIZE } = require('./protocol')

async function sendRequest(room, route, { retry = false, ...options } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(new URL(route, room.origin), {
        redirect: 'error', ...options,
        signal: AbortSignal.any([room.abort.signal, AbortSignal.timeout(42_000)]),
        headers: { Authorization: 'Bearer ' + room.key, ...(room.device && { 'X-Live-Chat-Device': room.device }), ...options.headers }
      })
      const result = await response.json().catch(() => ({}))
      if (response.ok) return result
      throw Object.assign(new Error(result.error || 'Le relais Internet a refusé l’envoi.'), { status: response.status })
    } catch (error) {
      if (room.abort.signal.aborted) throw new Error('Tu as quitté le salon pendant l’envoi.')
      if (!retry || attempt >= 2 || (error.status && error.status < 500 && error.status !== 409)) throw error
      await delay(800 * (attempt + 1), undefined, { signal: room.abort.signal })
    }
  }
}

function jsonPost(body) {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

async function sendLink(room, url, options, scope = 'broadcast') {
  const route = '/' + scope + '/links'
  const { id } = await sendRequest(room, route, jsonPost({ url, options }))
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('Réponse invalide du relais.')
  const until = Date.now() + 10 * 60_000
  while (Date.now() < until) {
    await delay(1500, undefined, { signal: room.abort.signal })
    const result = await sendRequest(room, route + '/' + id, { method: 'GET', retry: true })
    if (!result.pending) return result
  }
  throw new Error('La récupération du lien a pris trop de temps.')
}

async function sendMedia(room, source, options, report) {
  const file = await fs.open(source.file, 'r')
  let route
  let published = false
  try {
    const { size } = await file.stat()
    if (size > MAX_FILE || !size) throw new Error('Le fichier doit faire entre 1 octet et 2 Go.')
    const buffer = Buffer.alloc(Math.min(size, CHUNK_SIZE))
    if (size <= CHUNK_SIZE) {
      const { bytesRead } = await file.read(buffer, 0, size, 0)
      if (bytesRead !== size) throw new Error('Le fichier a changé pendant l’envoi.')
      const { senderAvatar, ...parameters } = options
      const query = new URLSearchParams(parameters)
      return await sendRequest(room, '/broadcast?' + query, {
        method: 'POST', headers: {
          'Content-Type': source.type,
          ...(senderAvatar && { 'X-Live-Chat-Avatar': senderAvatar })
        }, body: buffer
      })
    }
    const { id } = await sendRequest(room, '/broadcast/uploads', jsonPost({ size, type: source.type, options }))
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Mets à jour l’application du PC hôte pour envoyer ce fichier.')
    route = '/broadcast/uploads/' + id
    for (let offset = 0; offset < size;) {
      const length = Math.min(buffer.length, size - offset)
      const { bytesRead } = await file.read(buffer, 0, length, offset)
      if (bytesRead !== length) throw new Error('Le fichier a changé pendant l’envoi.')
      const part = await sendRequest(room, route + '?offset=' + offset, {
        method: 'PUT', retry: true, headers: { 'Content-Type': 'application/octet-stream' },
        body: buffer.subarray(0, length)
      })
      if (part.offset !== offset + length) throw new Error('Le relais n’a pas confirmé le transfert.')
      offset = part.offset
      report(Math.floor(100 * offset / size))
    }
    for (let attempt = 0; ; attempt++) {
      try {
        const event = await sendRequest(room, route, { method: 'POST', retry: true })
        published = true
        return event
      } catch (error) {
        if (error.status !== 429 || attempt >= 15) throw error
        await delay(3000, undefined, { signal: room.abort.signal })
      }
    }
  } finally {
    await file.close()
    if (route && !published) {
      void sendRequest({ ...room, abort: new AbortController() }, route, { method: 'DELETE' }).catch(() => {})
    }
  }
}

module.exports = { sendMedia, sendRequest, sendLink, jsonPost }
