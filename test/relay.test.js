const assert = require('node:assert/strict')
const { test } = require('node:test')
const { once } = require('node:events')
const { execFileSync } = require('node:child_process')
const { WebSocket } = require('ws')
const { startRelay } = require('../src/relay')
const { parseMessage, forwardDiscordMessage } = require('../src/discord')
const { Collection } = require('discord.js')
const { MAX_FILE, CHUNK_SIZE } = require('../src/protocol')

function client(relay, context, version = '1.4.2') {
  const socket = new WebSocket(relay.origin.replace('http:', 'ws:') + '/events', {
    headers: { Authorization: 'Bearer ' + relay.key, 'X-Live-Chat-Version': version }
  })
  const events = []
  socket.on('message', raw => {
    const data = JSON.parse(raw)
    if (data.event) events.push(data.event)
  })
  context.after(() => socket.close())
  return { socket, events }
}

test('un envoi avec pseudo est aussi lisible par les versions sans profil', async context => {
  const relay = await startRelay({ publicRoom: true })
  context.after(() => relay.close())
  const old = client(relay, context)
  const current = client(relay, context, '1.4.3')
  await Promise.all([once(old.socket, 'open'), once(current.socket, 'open')])
  const received = Promise.all([once(old.socket, 'message'), once(current.socket, 'message')])
  const reply = await broadcast(relay, '/broadcast', relay.key, JSON.stringify({
    text: 'Salut', senderName: '  Studio 🎧  ', senderAvatar: 'https://example.org/photo.jpg'
  }))
  assert.equal(reply.status, 201)
  await received
  assert.equal(current.events[0].senderName, 'Studio 🎧')
  assert.equal(current.events[0].senderAvatar, '')
  assert.equal(old.events[0].text, 'Salut')
  assert.equal(old.events[0].senderName, undefined)
})

function broadcast(relay, endpoint, key, body, type = 'application/json') {
  return fetch(relay.origin + endpoint, {
    method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': type }, body
  })
}

function makeVideo(seconds) {
  return execFileSync(require('ffmpeg-static'), [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=blue:s=64x64:r=25',
    '-t', String(seconds), '-c:v', 'libx264', '-threads', '1', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'
  ])
}

test('une vidéo prend sa durée par défaut et peut seulement être raccourcie', async context => {
  const relay = await startRelay()
  context.after(() => relay.close())
  const old = client(relay, context, '1.6.1')
  const current = client(relay, context, '1.6.2')
  await Promise.all([once(old.socket, 'open'), once(current.socket, 'open')])
  const video = makeVideo(46.24)
  async function send(query) {
    const received = Promise.all([once(old.socket, 'message'), once(current.socket, 'message')])
    const response = await broadcast(relay, '/broadcast' + query, relay.key, video, 'video/mp4')
    assert.equal(response.status, 201)
    await received
    return current.events.at(-1)
  }
  const full = await send('')
  assert.equal(full.endsAt - full.startAt, 46240)
  assert.equal(old.events[0].endsAt - old.events[0].startAt, 45000)
  const shortened = await send('?seconds=0.5')
  assert.equal(shortened.endsAt - shortened.startAt, 500)
  const oversized = await send('?seconds=70')
  assert.equal(oversized.endsAt - oversized.startAt, 46240)
})

test('deux clients reçoivent les mêmes événements et peuvent télécharger le même GIF', async context => {
  const relay = await startRelay()
  context.after(() => relay.close())
  const first = client(relay, context)
  const second = client(relay, context)
  await Promise.all([once(first.socket, 'open'), once(second.socket, 'open')])
  const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
  const options = new URLSearchParams({ text: 'Salut les potes 👋', position: 'tl', caption: 'below', size: '42', seconds: '3' })
  const received = Promise.all([once(first.socket, 'message'), once(second.socket, 'message')])
  const result = await broadcast(relay, '/broadcast?' + options, relay.key, gif, 'image/gif')
  assert.equal(result.status, 201)
  await received
  assert.equal(first.events.length, 1)
  assert.deepEqual(first.events, second.events)
  const [event] = first.events
  assert.equal(event.text, options.get('text'))
  assert.equal(event.position, 'tl')
  assert.equal(event.caption, 'below')
  assert.equal(event.size, 42)
  assert.equal(event.endsAt - event.startAt, 3000)
  const clip = await fetch(relay.origin + '/media/' + event.id, { headers: { Range: 'bytes=0-5' } })
  assert.equal(clip.status, 206)
  assert.equal(await clip.text(), 'GIF89a')
  const textResult = await broadcast(relay, '/webhook', relay.webhook, JSON.stringify({ text: 'Discord ou autre' }))
  assert.equal(textResult.status, 201)
  assert.ok((await textResult.json()).startAt >= event.endsAt)
})

test('le relais distingue les clés et rejette un faux média', async context => {
  const relay = await startRelay()
  context.after(() => relay.close())
  const secret = await broadcast(relay, '/webhook', relay.key, '{}')
  assert.equal(secret.status, 401)
  const media = await broadcast(relay, '/broadcast', relay.key, 'html', 'video/mp4')
  assert.equal(media.status, 415)
  const empty = await broadcast(relay, '/broadcast', relay.key, '{}')
  assert.equal(empty.status, 400)
})

test('le relais diffuse une image PNG et la sert avec le bon type', async context => {
  const relay = await startRelay({ publicRoom: true })
  context.after(() => relay.close())
  const viewer = client(relay, context)
  await once(viewer.socket, 'open')
  const received = once(viewer.socket, 'message')
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLssAAAAASUVORK5CYII=', 'base64')
  const published = await broadcast(relay, '/broadcast', relay.key, png, 'image/png')
  assert.equal(published.status, 201)
  await received
  const [event] = viewer.events
  assert.equal(event.kind, 'image')
  const media = await fetch(relay.origin + '/media/' + event.id)
  assert.equal(media.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await media.arrayBuffer()), png)
  const mismatch = await broadcast(relay, '/broadcast', relay.key, png, 'image/jpeg')
  assert.equal(mismatch.status, 415)
})

test('un fichier de plus de 20 Mo est assemblé sur disque avec reprise et lecture partielle', async context => {
  const relay = await startRelay()
  context.after(() => relay.close())
  const size = 6 * CHUNK_SIZE + 12
  const init = async bytes => broadcast(relay, '/broadcast/uploads', relay.key, JSON.stringify({
    size: bytes, type: 'video/mp4', options: { text: 'Média volumineux' }
  }))
  assert.equal((await init(MAX_FILE + 1)).status, 413)
  const maximum = await init(MAX_FILE)
  assert.equal(maximum.status, 201)
  const maxId = (await maximum.json()).id
  const auth = { Authorization: 'Bearer ' + relay.key }
  const cancelled = await fetch(relay.origin + '/broadcast/uploads/' + maxId, { method: 'DELETE', headers: auth })
  assert.equal(cancelled.status, 200)

  const { id } = await (await init(size)).json()
  const route = relay.origin + '/broadcast/uploads/' + id
  const clip = relay.origin + '/media/' + id
  const put = (offset, body) => fetch(route + '?offset=' + offset, { method: 'PUT', headers: auth, body })
  const commit = () => fetch(route, { method: 'POST', headers: auth })
  assert.equal((await commit()).status, 409)
  assert.equal((await fetch(clip)).status, 404)
  const video = makeVideo(.4)
  const firstChunk = Buffer.alloc(CHUNK_SIZE)
  video.copy(firstChunk)
  firstChunk.writeUInt32BE(size - video.length, video.length)
  firstChunk.write('free', video.length + 4)
  await (await put(0, firstChunk)).json()
  const retry = await (await put(0, firstChunk)).json()
  assert.equal(retry.offset, CHUNK_SIZE)
  const chunk = Buffer.alloc(CHUNK_SIZE)
  for (let offset = CHUNK_SIZE; offset < size; offset += CHUNK_SIZE) {
    const body = chunk.subarray(0, Math.min(CHUNK_SIZE, size - offset))
    const received = await (await put(offset, body)).json()
    assert.equal(received.offset, offset + body.length)
  }
  const event = await (await commit()).json()
  assert.equal(event.fileSize, size)
  assert.deepEqual(await (await commit()).json(), event)
  const tail = await fetch(clip, { headers: { Range: 'bytes=-12' } })
  assert.equal(tail.status, 206)
  assert.equal(tail.headers.get('content-range'), 'bytes ' + (size - 12) + '-' + (size - 1) + '/' + size)
  assert.deepEqual(Buffer.from(await tail.arrayBuffer()), chunk.subarray(0, 12))
})

test('Discord peut transmettre les réglages et une légende sur plusieurs lignes', () => {
  assert.deepEqual(parseMessage('!ecran 12 40 tc below 50\nSalut !\nDeuxième ligne'), {
    seconds: '12', size: '40', position: 'tc', caption: 'below', volume: '50', text: 'Salut !\nDeuxième ligne'
  })
})

test('Discord transmet le texte, les pièces jointes média et les liens au même relais', async () => {
  const signal = new AbortController().signal
  const sent = []
  const relay = {
    publish(options) { sent.push({ text: options.text }) },
    publishLink(options, url) {
      if (url === 'https://example.org/page') throw Object.assign(new Error('Page HTML'), { status: 422 })
      sent.push({ text: options.text, url })
    }
  }
  const message = (content, attachments = [], embeds = []) => ({
    content, attachments: new Collection(attachments.map((item, index) => [index, item])), embeds
  })
  await forwardDiscordMessage(message('Salut depuis Discord !'), relay, signal)
  for (const name of ['clip.mp4', 'reaction.gif', 'son.ogg']) {
    const url = 'https://cdn.discordapp.com/attachments/1/2/' + name + '?signature=1'
    await forwardDiscordMessage(message(name, [{ name, url, size: 1024 }]), relay, signal)
    assert.deepEqual(sent.at(-1), { text: name, url })
  }
  await forwardDiscordMessage(message('Voilà https://example.org/clip.mp4'), relay, signal)
  assert.deepEqual(sent.at(-1), { text: 'Voilà', url: 'https://example.org/clip.mp4' })
  await forwardDiscordMessage(message('https://example.org/page'), relay, signal)
  assert.deepEqual(sent.at(-1), { text: 'https://example.org/page' })
  assert.deepEqual(sent[0], { text: 'Salut depuis Discord !' })
  const preview = { image: { url: 'https://example.org/reaction.gif' } }
  await forwardDiscordMessage(message('https://example.org/page', [], [preview]), relay, signal)
  assert.deepEqual(sent.at(-1), { text: '', url: 'https://example.org/reaction.gif' })
})
