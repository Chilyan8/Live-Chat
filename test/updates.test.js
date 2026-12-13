const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { checkForUpdate, compareVersions, WINDOWS_ASSET } = require('../src/updates')
const { installUpdate, newestInstallation } = require('../src/install-update')

function release(tag) {
  const assetUrl = 'https://github.com/Chilyan8/Live-Chat/releases/download/' + tag + '/' + WINDOWS_ASSET
  return {
    tag_name: tag, draft: false, prerelease: false,
    assets: [{ name: WINDOWS_ASSET, state: 'uploaded', browser_download_url: assetUrl, digest: 'sha256:' + 'a'.repeat(64), size: 12 }]
  }
}

test('une version plus récente fournit le ZIP GitHub et son empreinte', async () => {
  const newer = release('v1.10.0')
  const request = async (url, options) => {
    assert.equal(url, 'https://api.github.com/repos/Chilyan8/Live-Chat/releases/latest')
    assert.equal(options.redirect, 'error')
    return Response.json(newer)
  }
  assert.deepEqual(await checkForUpdate('1.9.9', request), {
    version: '1.10.0', assetUrl: newer.assets[0].browser_download_url, digest: newer.assets[0].digest, size: 12
  })
  assert.ok(Number.isNaN(compareVersions(undefined, '1.4.0')))
})

test('aucune proposition pour les versions anciennes, incomplètes ou non publiées', async () => {
  const versions = [
    release('v1.2.0'),
    release('v1.1.9'),
    release('v2.0.0-beta.1'),
    { ...release('v2.0.0'), draft: true },
    { ...release('v2.0.0'), prerelease: true },
    { ...release('v2.0.0'), assets: [] },
    { ...release('v2.0.0'), assets: [{ ...release('v2.0.0').assets[0], browser_download_url: 'https://example.com/update.zip' }] },
    { ...release('v2.0.0'), assets: [{ ...release('v2.0.0').assets[0], digest: null }] }
  ]
  for (const candidate of versions) {
    assert.equal(await checkForUpdate('1.2.0', async () => Response.json(candidate)), null)
  }
  assert.equal(await checkForUpdate('1.2.0', async () => new Response(null, { status: 404 })), null)
})

test('un téléchargement qui ne correspond pas à son empreinte ne peut pas être installé', async context => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'live-chat-update-test-'))
  context.after(() => fs.rm(root, { recursive: true, force: true }))
  const candidate = await checkForUpdate('1.4.0', async () => Response.json(release('v1.5.0')))
  await assert.rejects(installUpdate(root, candidate, {
    signal: new AbortController().signal,
    progress: () => {},
    request: async () => new Response(Buffer.alloc(12))
  }), /vérification/)
  assert.equal(await newestInstallation(root, '1.4.0'), null)
  assert.deepEqual(await fs.readdir(root), [])
})

test('le relais public renvoie le numéro requis à un client trop ancien', async context => {
  const { startRelay } = require('../src/relay')
  const { WebSocket } = require('ws')
  const { once } = require('node:events')
  const relay = await startRelay({ publicRoom: true, minimumVersion: () => '1.4.0' })
  context.after(() => relay.close())
  const connect = version => new WebSocket(relay.origin.replace('http:', 'ws:') + '/events', {
    headers: { Authorization: 'Bearer ' + relay.key, 'X-Live-Chat-Version': version }
  })
  const legacy = connect('1.3.0')
  legacy.on('error', () => {})
  const [, response] = await once(legacy, 'unexpected-response')
  response.resume()
  assert.equal(response.statusCode, 426)
  assert.equal(response.headers['x-live-chat-minimum-version'], '1.4.0')
  const current = connect('1.4.0')
  context.after(() => current.close())
  await once(current, 'open')
})
