#Requires -RunAsAdministrator
<#
  Membuat Cloudflare Tunnel untuk billing di localhost:3000 dan memasangnya
  sebagai Windows service.

  Contoh:
    powershell -ExecutionPolicy Bypass -File .\deploy\cloudflared\install-tunnel.ps1 `
      -Hostname billing.kaliwarunet.my.id `
      -TunnelName billing `
      -CloudflaredPath C:\cloudflared\cloudflared.exe
#>
param(
  [string]$TunnelName = 'billing',
  [string]$Hostname = 'billing.kaliwarunet.my.id',
  [string]$CloudflaredPath = 'C:\cloudflared\cloudflared.exe'
)

$ErrorActionPreference = 'Stop'

function Write-Info {
  param([string]$Message)
  Write-Host "[INFO] $Message" -ForegroundColor Cyan
}

function Write-WarnMsg {
  param([string]$Message)
  Write-Host "[WARN] $Message" -ForegroundColor Yellow
}

if (-not (Test-Path $CloudflaredPath)) {
  throw "cloudflared tidak ditemukan di $CloudflaredPath. Download dari https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/"
}

$configDir = Join-Path $env:USERPROFILE '.cloudflared'
New-Item -ItemType Directory -Force -Path $configDir | Out-Null

Write-Info 'Login Cloudflare. Pilih kaliwarunet.my.id di browser jika diminta.'
& $CloudflaredPath tunnel login

Write-Info "Membuat tunnel '$TunnelName'..."
$created = (& $CloudflaredPath tunnel create $TunnelName 2>&1 | Out-String)
Write-Host $created

$match = [regex]::Match($created, 'id\s+([0-9a-fA-F-]{36})')
if (-not $match.Success) {
  throw 'UUID tunnel tidak terbaca. Isi deploy/cloudflared/config.yml.example secara manual.'
}
$tunnelId = $match.Groups[1].Value
$credentialsPath = Join-Path $configDir "$tunnelId.json"

if (-not (Test-Path $credentialsPath)) {
  throw "File credentials tidak ditemukan: $credentialsPath"
}

$config = @"
tunnel: $tunnelId
credentials-file: '$credentialsPath'

ingress:
  - hostname: $Hostname
    service: http://localhost:3000
  - service: http_status:404
"@

$configPath = Join-Path $configDir 'config.yml'
[System.IO.File]::WriteAllText($configPath, $config, (New-Object System.Text.UTF8Encoding($false)))
Write-Info "Config ditulis: $configPath"

Write-Info "Menambahkan DNS $Hostname -> tunnel $TunnelName ..."
& $CloudflaredPath tunnel route dns $TunnelName $Hostname 2>&1
if ($LASTEXITCODE -ne 0) {
  Write-WarnMsg 'Route DNS gagal. Mungkin record sudah ada. Coba manual:'
  Write-Host "  & '$CloudflaredPath' tunnel route dns $TunnelName $Hostname --overwrite-dns"
}

Write-Info 'Memasang cloudflared sebagai Windows service...'
& $CloudflaredPath --config $configPath service install
& $CloudflaredPath service status

Write-Host ''
Write-Host "Akses: https://$Hostname" -ForegroundColor Green
Write-WarnMsg 'Set TRUST_PROXY="true" di .env lalu restart aplikasi billing.'
