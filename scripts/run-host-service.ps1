param(
    [Parameter(Mandatory)]
    [ValidateSet('public-room', 'discord-public')]
    [string] $Service
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$logDirectory = Join-Path $env:LOCALAPPDATA 'Live-Chat'
New-Item -ItemType Directory -Force -Path $logDirectory | Out-Null

$launch = @{
    FilePath = (Get-Command node.exe -ErrorAction Stop).Source
    WorkingDirectory = $root
    ArgumentList = "scripts/$Service.js"
    WindowStyle = 'Hidden'
    RedirectStandardOutput = Join-Path $logDirectory "$Service.out.log"
    RedirectStandardError = Join-Path $logDirectory "$Service.err.log"
    PassThru = $true
    Wait = $true
}
$hostProcess = Start-Process @launch
exit $hostProcess.ExitCode
