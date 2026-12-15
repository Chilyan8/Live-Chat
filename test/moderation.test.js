const assert = require('node:assert/strict')
const { test } = require('node:test')
const { on, once } = require('node:events')
const { randomBytes } = require('node:crypto')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { WebSocket } = require('ws')
const { startRelay } = require('../src/relay')
const { memberId } = require('../src/room-access')

const secret = () => randomBytes(32).toString('base64url')

function request(relay, route, device, body, extra = {}) {
  return fetch(relay.origin + route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: 'Bearer ' + relay.key, 'X-Live-Chat-Device': device,
      'Content-Type': 'application/json', ...extra
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
}

function socket(relay, device, name) {
  return new WebSocket(relay.origin.replace('http:', 'ws:') + '/events', {
    headers: {
      Authorization: 'Bearer ' + relay.key, 'X-Live-Chat-Version': '1.8.0',
      'X-Live-Chat-Device': device, 'X-Live-Chat-Name': Buffer.from(name).toString('base64url')
    }
  })
}

function rejected(relay, device) {
  const client = socket(relay, device, 'En attente')
  return new Promise((resolve, reject) => {
    client.once('open', () => { client.close(); reject(new Error('Accès accordé par erreur')) })
    client.once('error', () => {})
    client.once('unexpected-response', (req, res) => {
      res.resume()
      req.destroy()
      client.terminate()
      resolve({ status: res.statusCode, headers: res.headers })
    })
  })
}

async function messageMatching(client, matches) {
  for await (const [raw] of on(client, 'message', { signal: AbortSignal.timeout(3000) })) {
    const message = JSON.parse(raw)
    if (matches(message)) return message
  }
}

test('les droits, sanctions et actions restent cohérents après reconnexion et redémarrage', async context => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'live-chat-moderation-'))
  const ownerKey = secret()
  const store = { ownerKey, file: path.join(dir, 'moderation.json') }
  let relay = await startRelay({ moderation: store })
  context.after(async () => { relay.close(); await fs.rm(dir, { recursive: true, force: true }) })
  const owner = secret(), guest = secret(), moderator = secret(), kicked = secret(), newcomer = secret()
  const proof = { 'X-Live-Chat-Owner': ownerKey }
  const admin = (action, device, extra) =>
    request(relay, '/admin', owner, { action, target: memberId(device), ...extra }, proof)
  const send = device => request(relay, '/broadcast', device, { text: 'Bonjour' })
  await (await request(relay, '/admin', owner, undefined, proof)).json()
  const member = socket(relay, guest, 'Invité')
  const delegate = socket(relay, moderator, 'Modérateur')
  const expelled = socket(relay, kicked, 'Invité 2')
  await Promise.all([once(member, 'open'), once(delegate, 'open'), once(expelled, 'open')])
  assert.equal((await request(relay, '/admin', guest, { action: 'ban', target: memberId(moderator) })).status, 403)
  assert.equal((await admin('grant', moderator)).status, 200)
  assert.equal((await request(relay, '/admin', moderator, { action: 'grant', target: memberId(guest) })).status, 403)

  const muteReason = 'Essai de modération'
  const mute = messageMatching(member, message => message.permission?.muted)
  assert.equal((await admin('mute', guest, { reason: muteReason })).status, 200)
  assert.equal((await mute).permission.muteReason, muteReason)
  const arrival = messageMatching(member, message => message.event?.text === 'Bonjour')
  assert.equal((await send(owner)).status, 201)
  assert.equal((await arrival).event.text, 'Bonjour')
  assert.equal((await send(guest)).status, 403)
  assert.equal((await request(relay, '/broadcast/uploads', guest, { type: 'video/mp4', size: 12 })).status, 403)
  assert.equal((await request(relay, '/broadcast/links', guest, { url: 'https://example.org/clip.mp4' })).status, 403)
  assert.equal((await admin('unmute', guest)).status, 200)
  assert.equal((await send(guest)).status, 201)

  const kickClose = once(expelled, 'close')
  assert.equal((await admin('kick', kicked)).status, 200)
  assert.equal((await kickClose)[0], 4008)
  assert.equal((await rejected(relay, kicked)).status, 403)
  const banReason = 'Liens répétés\naprès avertissement 🚫'
  const ban = messageMatching(member, message => message.moderation?.kind === 'ban')
  const banClose = once(member, 'close')
  assert.equal((await admin('ban', guest, { reason: banReason })).status, 200)
  assert.equal((await ban).moderation.reason, banReason)
  assert.equal((await banClose)[0], 4003)
  assert.equal((await rejected(relay, guest)).headers['x-live-chat-banned'], '1')
  assert.equal((await send(guest)).status, 403)

  relay.close()
  relay = await startRelay({ moderation: store })
  const denied = await rejected(relay, guest)
  assert.equal(denied.status, 403)
  assert.equal(Buffer.from(denied.headers['x-live-chat-ban-reason'], 'base64url').toString(), banReason)
  assert.equal((await admin('unban', guest)).status, 200)
  const rejoined = socket(relay, guest, 'Invité renommé')
  await once(rejoined, 'open')
  assert.equal((await admin('approve', guest)).status, 200)
  assert.equal((await admin('restrict', guest, { enabled: true })).status, 200)
  const waiting = await rejected(relay, newcomer)
  assert.equal(waiting.status, 403)
  assert.equal(waiting.headers['x-live-chat-banned'], undefined)
  assert.equal((await admin('approve', newcomer)).status, 200)
  await once(socket(relay, newcomer, 'Nouveau'), 'open')
  const response = await request(relay, '/admin', owner, undefined, proof)
  const { logs, members } = await response.json()
  for (const action of ['grant', 'mute', 'unmute', 'kick', 'ban', 'unban', 'restrict', 'approve']) {
    assert.ok(logs.some(log => log.action === action && Date.parse(log.at)), action)
  }
  assert.ok(logs.some(log => log.reason === muteReason))
  assert.ok(members.some(entry => entry.id === memberId(moderator) && entry.admin))
})
