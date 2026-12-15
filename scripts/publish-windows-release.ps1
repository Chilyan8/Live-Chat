$ErrorActionPreference = 'Stop'

$tag = $env:GITHUB_REF_NAME
$repository = $env:GITHUB_REPOSITORY
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
if ($env:GITHUB_EVENT_NAME -ne 'push' -or $env:GITHUB_REF_TYPE -ne 'tag' -or $tag -cne "v$version") {
    throw 'La publication doit être lancée par le push du tag correspondant à la version.'
}

$archiveNames = @('Live-Chat-Installation-Windows-x64.zip', 'Live-Chat-Windows-x64.zip')
$archives = foreach ($name in $archiveNames) {
    Get-Item -LiteralPath "dist/$tag/$name"
}
$maxUpdateBytes = node -p "require('./src/updates').MAX_UPDATE_BYTES"
if ($LASTEXITCODE -ne 0 -or $archives[1].Length -gt [long]$maxUpdateBytes) {
    throw 'Le ZIP de mise à jour dépasse la limite du programme de mise à jour.'
}

$lookup = gh release view $tag --repo $repository --json databaseId,isDraft 2>$null
if ($LASTEXITCODE -ne 0) {
    gh release create $tag --repo $repository --verify-tag --draft --title "Live-Chat $tag" --generate-notes
    if ($LASTEXITCODE -ne 0) { throw "Impossible de créer le brouillon pour $tag." }
    $lookup = gh release view $tag --repo $repository --json databaseId,isDraft
    if ($LASTEXITCODE -ne 0) { throw "Impossible de retrouver le brouillon pour $tag." }
}
$release = $lookup | ConvertFrom-Json
if (-not $release.isDraft) {
    Write-Output "La release $tag est déjà publiée."
    return
}

$assetPaths = @($archives.FullName)
gh release upload $tag @assetPaths --repo $repository --clobber
if ($LASTEXITCODE -ne 0) { throw "L'envoi des ZIP de $tag a échoué." }

$headers = @{
    Authorization = 'Bearer ' + $env:GH_TOKEN
    Accept = 'application/vnd.github+json'
    'User-Agent' = 'Live-Chat-Release'
}
$api = "https://api.github.com/repos/$repository/releases"
$assets = Invoke-RestMethod "$api/$($release.databaseId)/assets?per_page=100" -Headers $headers
foreach ($archive in $archives) {
    $asset = $assets | Where-Object name -CEQ $archive.Name
    $digest = 'sha256:' + (Get-FileHash -LiteralPath $archive.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($asset.state -ne 'uploaded' -or $asset.size -ne $archive.Length -or $asset.digest -cne $digest) {
        throw "Le ZIP $($archive.Name) ne correspond pas au fichier compilé."
    }
}

$latest = Invoke-RestMethod "$api/latest" -Headers $headers -SkipHttpErrorCheck -StatusCodeVariable latestStatus
if ($latestStatus -notin 200, 404) {
    throw "Impossible de vérifier la dernière release (HTTP $latestStatus)."
}
$latestVersion = [version]'0.0.0'
$makeLatest = $latestStatus -eq 404 -or
    -not [version]::TryParse(([string]$latest.tag_name).TrimStart('v'), [ref]$latestVersion) -or
    [version]$version -gt $latestVersion
$latestFlag = if ($makeLatest) { '--latest' } else { '--latest=false' }
gh release edit $tag --repo $repository --draft=false --prerelease=false $latestFlag
if ($LASTEXITCODE -ne 0) { throw "La publication de $tag a échoué." }
