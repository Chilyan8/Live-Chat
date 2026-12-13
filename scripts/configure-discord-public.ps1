param(
    [Parameter(Mandatory)] [ValidatePattern('^\d{17,22}$')] [string] $GuildId,
    [Parameter(Mandatory)] [ValidatePattern('^\d{17,22}$')] [string] $ChannelId,
    [switch] $Dialog
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$discordConfigDirectory = Join-Path $env:LOCALAPPDATA 'Live-Chat'
$discordConfigFile = Join-Path $discordConfigDirectory 'discord-public.json'
$discordBridge = Join-Path $PSScriptRoot 'discord-public.js'
$discordBridgePattern = [regex]::Escape($discordBridge)
$runningBridge = Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -match $discordBridgePattern }
if ($runningBridge) { throw 'La passerelle Discord Live-Chat tourne deja.' }

Write-Host 'Connexion de Discord au salon public de Live-Chat'
Write-Host "Salon Discord : https://discord.com/channels/$GuildId/$ChannelId"
Write-Host 'Utilise le jeton du bot dans le portail Discord, onglet Bot.'
if ($Dialog) {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $form = New-Object Windows.Forms.Form
    $form.Text = 'Live-Chat - Jeton du bot Discord'
    $form.StartPosition = 'CenterScreen'
    $form.ClientSize = [Drawing.Size]::new(464, 152)
    $form.FormBorderStyle = 'FixedDialog'
    $form.MaximizeBox = $false
    $form.MinimizeBox = $false
    $label = New-Object Windows.Forms.Label
    $label.Text = 'Colle le jeton du bot Live-Chat, puis clique sur Connecter.'
    $label.SetBounds(18, 19, 428, 24)
    $inputField = New-Object Windows.Forms.TextBox
    $inputField.UseSystemPasswordChar = $true
    $inputField.SetBounds(18, 49, 428, 24)
    $connectButton = New-Object Windows.Forms.Button
    $connectButton.Text = 'Connecter'
    $connectButton.SetBounds(238, 96, 100, 30)
    $connectButton.DialogResult = 'OK'
    $cancelButton = New-Object Windows.Forms.Button
    $cancelButton.Text = 'Annuler'
    $cancelButton.SetBounds(346, 96, 100, 30)
    $cancelButton.DialogResult = 'Cancel'
    $form.AcceptButton = $connectButton
    $form.CancelButton = $cancelButton
    $form.Controls.AddRange(@($label, $inputField, $connectButton, $cancelButton))
    $form.ActiveControl = $inputField
    try {
        if ($form.ShowDialog() -ne [Windows.Forms.DialogResult]::OK) {
            Write-Host 'Configuration annulee.'
            return
        }
        $tokenBytes = [Text.Encoding]::UTF8.GetBytes($inputField.Text.Trim())
    } finally {
        $inputField.Clear()
        $form.Dispose()
    }
} else {
    $discordSecureToken = Read-Host 'Jeton du bot (masque)' -AsSecureString
    $tokenPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($discordSecureToken)
    try {
        $tokenBytes = [Text.Encoding]::UTF8.GetBytes([Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPointer).Trim())
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPointer)
    }
}
try {
    if ($tokenBytes.Length -lt 20) { throw 'Jeton du bot vide ou incomplet.' }
    $protectedToken = [Security.Cryptography.ProtectedData]::Protect(
        $tokenBytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser
    )
} finally {
    [Array]::Clear($tokenBytes, 0, $tokenBytes.Length)
}

New-Item -ItemType Directory -Force -Path $discordConfigDirectory | Out-Null
$discordConfig = '{{"guild":"{0}","channel":"{1}","encryptedToken":"{2}"}}' -f $GuildId, $ChannelId, [Convert]::ToBase64String($protectedToken)
[IO.File]::WriteAllText($discordConfigFile, $discordConfig, [Text.UTF8Encoding]::new($false))
Write-Host 'Configuration locale enregistree.'

$discordLog = Join-Path $discordConfigDirectory 'discord-public.out.log'
$discordErrors = Join-Path $discordConfigDirectory 'discord-public.err.log'
$discordLaunch = @{
    FilePath = (Get-Command node.exe).Source
    ArgumentList = '"' + $discordBridge + '"'
    WorkingDirectory = Split-Path -Parent $PSScriptRoot
    WindowStyle = 'Hidden'
    RedirectStandardOutput = $discordLog
    RedirectStandardError = $discordErrors
    PassThru = $true
}
$discordBridgeProcess = Start-Process @discordLaunch

for ($attempt = 0; $attempt -lt 20; $attempt++) {
    $discordBridgeProcess.Refresh()
    if ($discordBridgeProcess.HasExited) { throw (Get-Content -LiteralPath $discordErrors -Raw) }
    if ((Get-Content -LiteralPath $discordLog -Raw) -match 'Discord connect') {
        Write-Host 'Discord est connecte au salon. La passerelle tourne en arriere-plan.'
        return
    }
    Start-Sleep -Milliseconds 500
}
Write-Host "La passerelle est lancee. Etat : $discordLog"
