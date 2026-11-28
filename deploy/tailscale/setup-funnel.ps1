#Requires -RunAsAdministrator
<#
  Menyalakan Tailscale Funnel untuk billing yang berjalan di localhost.

  Contoh:
    powershell -ExecutionPolicy Bypass -File .\deploy\tailscale\setup-funnel.ps1 -Port 3000

  Hentikan/reset:
    powershell -ExecutionPolicy Bypass -File .\deploy\tailscale\setup-funnel.ps1 -Reset
#>
param(
  [int]$Port = 3000,
  [switch]$Reset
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

if (-not (Get-Command tailscale -ErrorAction SilentlyContinue)) {
  throw 'Tailscale belum terinstal. Install dari https://tailscale.com/download/windows lalu jalankan ulang script ini.'
}

if ($Reset) {
  Write-Info 'Menghapus konfigurasi Funnel...'
  & tailscale funnel reset
  exit 0
}

$status = & tailscale status 2>&1
if ($LASTEXITCODE -ne 0 -or ($status | Out-String) -match 'Logged out') {
  Write-Info 'Tailscale belum login. Browser akan dibuka untuk login...'
  & tailscale up
}

Write-Info 'Pastikan di https://login.tailscale.com/admin/dns : MagicDNS = ON, HTTPS = ON.'
Write-Info 'Pastikan di https://login.tailscale.com/admin/acls : Funnel diizinkan (Add Funnel to policy).'
Read-Host 'Tekan ENTER jika sudah diaktifkan, atau Ctrl+C untuk membatalkan'

if ($Port -lt 1 -or $Port -gt 65535) {
  throw "Port tidak valid: $Port"
}

Write-Info "Menyalakan Funnel: https internet -> localhost:$Port ..."
& tailscale funnel --bg $Port

Write-Info 'Konfigurasi Funnel/Serve saat ini:'
& tailscale serve status

Write-Host ''
Write-Host 'Akses dari luar jaringan:' -ForegroundColor Green
Write-Host '  https://<nama-pc>.<nama-tailnet>.ts.net' -ForegroundColor Green
Write-Host 'Alamat pasti terlihat di admin console > Machines > mesin ini, atau dari'
Write-Host "perintah: tailscale funnel $Port"
Write-Host ''
Write-WarnMsg 'Set TRUST_PROXY="true" di .env lalu restart aplikasi billing.'
