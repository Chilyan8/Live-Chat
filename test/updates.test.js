const assert = require('node:assert/strict')
const { test } = require('node:test')
const { checkForUpdate, WINDOWS_ASSET } = require('../src/updates')

function release(tag) {
  const assetUrl = 'https://github.com/Chilyan8/Live-Chat/releases/download/' + tag + '/' + WINDOWS_ASSET
  return {
    tag_name: tag, draft: false, prerelease: false,
    assets: [{ name: WINDOWS_ASSET, state: 'uploaded', browser_download_url: assetUrl }]
  }
}

test('une version plus récente propose le ZIP GitHub et respecte le choix', async () => {
  const newer = release('v1.10.0')
  const request = async (url, options) => {
    assert.equal(url, 'https://api.github.com/repos/Chilyan8/Live-Chat/releases/latest')
    assert.equal(options.redirect, 'error')
    return Response.json(newer)
  }
  const prompts = []
  const downloads = []
  const download = url => downloads.push(url)
  for (const accepted of [false, true]) {
    await checkForUpdate('1.9.9', {
      request, download,
      confirm(version) {
        prompts.push(version)
        return accepted
      }
    })
  }
  assert.deepEqual(prompts, ['1.10.0', '1.10.0'])
  assert.deepEqual(downloads, [newer.assets[0].browser_download_url])
})

test('aucune proposition pour les versions anciennes, incomplètes ou non publiées', async () => {
  const versions = [
    release('v1.2.0'),
    release('v1.1.9'),
    release('v2.0.0-beta.1'),
    { ...release('v2.0.0'), draft: true },
    { ...release('v2.0.0'), prerelease: true },
    { ...release('v2.0.0'), assets: [] },
    { ...release('v2.0.0'), assets: [{ ...release('v2.0.0').assets[0], browser_download_url: 'https://example.com/update.zip' }] }
  ]
  for (const candidate of versions) {
    await checkForUpdate('1.2.0', { request: async () => Response.json(candidate), confirm: assert.fail, download: assert.fail })
  }
  await checkForUpdate('1.2.0', {
    request: async () => new Response(null, { status: 404 }), confirm: assert.fail, download: assert.fail
  })
})
