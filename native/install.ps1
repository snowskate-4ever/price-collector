param(
    [string]$ExtensionId = ""
)

$ErrorActionPreference = "Stop"
$NativeDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$HostScript = Join-Path $NativeDir "read-file-host.ps1"
$ManifestTemplate = Join-Path $NativeDir "host-manifest.template.json"
$ManifestOut = Join-Path $NativeDir "host-manifest.json"

if (-not (Test-Path $HostScript)) {
    throw "read-file-host.ps1 not found"
}

$manifest = Get-Content $ManifestTemplate -Raw | ConvertFrom-Json
$manifest.path = $HostScript

if ($ExtensionId) {
    $manifest.allowed_origins = @("chrome-extension://$ExtensionId/")
}

$manifest | ConvertTo-Json -Depth 5 | Set-Content -Path $ManifestOut -Encoding UTF8

$regPath = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.motocomfort.pricelist"
New-Item -Path $regPath -Force | Out-Null
Set-ItemProperty -Path $regPath -Name "(default)" -Value $ManifestOut

Write-Host "Native Messaging Host installed."
Write-Host "Registry: $regPath"
Write-Host "Manifest: $ManifestOut"
if (-not $ExtensionId) {
    Write-Host "Warning: Extension ID not set. Edit host-manifest.json allowed_origins after loading the extension in Chrome."
}
