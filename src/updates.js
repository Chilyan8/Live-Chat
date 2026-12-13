const REPOSITORY = 'Chilyan8/Live-Chat'
const WINDOWS_ASSET = 'Live-Chat-Windows-x64.zip'
const LATEST_RELEASE = 'https://api.github.com/repos/' + REPOSITORY + '/releases/latest'
const AUTOMATIC_UPDATE_VERSION = '1.4.0'
const MAX_UPDATE_BYTES = 650_000_000

function stableVersion(tag) {
  const match = typeof tag === 'string' && /^v?(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.exec(tag)
  return match ? match.slice(1).map(Number) : null
}

function compareVersions(first, second) {
  const left = stableVersion(first)
  const right = stableVersion(second)
  if (!left || !right) return NaN
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return Math.sign(left[index] - right[index])
  }
  return 0
}

function availableUpdate(installedVersion, release) {
  if (!release || release.draft || release.prerelease) return null
  if (compareVersions(release.tag_name, installedVersion) !== 1) return null
  const assetUrl = 'https://github.com/' + REPOSITORY + '/releases/download/' + release.tag_name + '/' + WINDOWS_ASSET
  const asset = Array.isArray(release.assets) && release.assets.find(item =>
    item?.name === WINDOWS_ASSET && item.state === 'uploaded' && item.browser_download_url === assetUrl
  )
  if (!asset || !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
      !Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > MAX_UPDATE_BYTES) return null
  return { version: stableVersion(release.tag_name).join('.'), assetUrl, digest: asset.digest, size: asset.size }
}

async function checkForUpdate(installedVersion, request = fetch) {
  const response = await request(LATEST_RELEASE, {
    headers: { Accept: 'application/vnd.github+json', 'Cache-Control': 'no-cache' },
    redirect: 'error',
    signal: AbortSignal.timeout(6000)
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error('GitHub ne répond pas à la vérification des mises à jour.')
  return availableUpdate(installedVersion, await response.json())
}

module.exports = {
  WINDOWS_ASSET, AUTOMATIC_UPDATE_VERSION, compareVersions, stableVersion, checkForUpdate, MAX_UPDATE_BYTES
}
