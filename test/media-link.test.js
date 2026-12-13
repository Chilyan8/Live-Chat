const assert = require('node:assert/strict')
const { test } = require('node:test')
const { mediaUrl, publicIPv4 } = require('../src/media-link')
const { publicRoomEntry } = require('../src/public-room')
const { startRelay } = require('../src/relay')

test('les liens média et le salon public exigent une destination HTTPS publique', () => {
  for (const url of [
    'file:///video.mp4', 'http://example.org/video.mp4', 'https://127.0.0.1/video.mp4',
    'https://[::1]/video.mp4', 'https://10.2.3.4/video.mp4', 'https://me:password@example.org/video.mp4',
    'https://example.org:8443/video.mp4'
  ]) assert.throws(() => mediaUrl(url), { status: 400 })
  for (const ip of ['127.1.2.3', '192.168.1.1', '100.64.0.1', '169.254.169.254', '172.16.0.1', '10.0.0.1']) {
    assert.equal(publicIPv4(ip), false)
  }
  assert.equal(publicIPv4('8.8.8.8'), true)
  assert.equal(mediaUrl('https://cdn.example.org/test.gif?signature=a#t=8').href, 'https://cdn.example.org/test.gif?signature=a')
  const key = 'a'.repeat(32)
  const origin = 'https://example-room.trycloudflare.com'
  assert.deepEqual(publicRoomEntry({ version: 1, origin, key }), { origin, key })
  assert.throws(() => publicRoomEntry({ version: 1, origin: 'https://example.org', key }))
})

test('les liens passent par le relais et le salon public limite la taille des fichiers', async context => {
  const relay = await startRelay({ publicRoom: true })
  context.after(() => relay.close())
  const headers = { Authorization: 'Bearer ' + relay.key, 'Content-Type': 'application/json' }
  const send = async (route, body) => fetch(relay.origin + route, {
    method: 'POST', headers, body: JSON.stringify(body)
  })
  const forbidden = await send('/broadcast/links', { url: 'https://127.0.0.1/media.gif' })
  assert.equal(forbidden.status, 400)
  const oversized = await send('/broadcast/uploads', { type: 'video/webm', size: 100_000_001 })
  assert.equal(oversized.status, 413)
  const privateStatus = await fetch(relay.origin + '/broadcast/links/' + 'a'.repeat(36))
  assert.equal(privateStatus.status, 401)
})
