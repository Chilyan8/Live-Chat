const REPOSITORY = 'Chilyan8/Live-Chat'
const WINDOWS_ASSET = 'Live-Chat-Windows-x64.zip'
const LATEST_RELEASE = 'https://api.github.com/repos/' + REPOSITORY + '/releases/latest'

function stableVersion(tag) {
  const match = typeof tag === 'string' && /^v?(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.exec(tag)
  return match ? match.slice(1).map(Number) : null
}

function availableUpdate(installedVersion, release) {
  if (!release || release.draft || release.prerelease) return null
  const current = stableVersion(installedVersion)
  const latest = stableVersion(release.tag_name)
  if (!current || !latest) return null
  const difference = latest.findIndex((value, index) => value !== current[index])
  if (difference < 0 || latest[difference] < current[difference]) return null
  const assetUrl = 'https://github.com/' + REPOSITORY + '/releases/download/' + release.tag_name + '/' + WINDOWS_ASSET
  if (!Array.isArray(release.assets) || !release.assets.some(asset =>
    asset?.name === WINDOWS_ASSET && asset.state === 'uploaded' && asset.browser_download_url === assetUrl
  )) return null
  return { version: latest.join('.'), assetUrl }
}

async function checkForUpdate(installedVersion, { request = fetch, confirm, download }) {
  const response = await request(LATEST_RELEASE, {
    headers: { Accept: 'application/vnd.github+json' },
    redirect: 'error',
    signal: AbortSignal.timeout(6000)
  })
  if (!response.ok) return
  const update = availableUpdate(installedVersion, await response.json())
  if (update && await confirm(update.version)) await download(update.assetUrl)
}

module.exports = { WINDOWS_ASSET, checkForUpdate }
