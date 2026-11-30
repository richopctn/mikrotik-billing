# Jalankan file ini dengan PowerShell sebagai Administrator.
# Fungsi:
#   1. Mendaftarkan auto-start billing + cloudflared saat Windows boot (tanpa login).
#   2. Mengutamakan DNS 1.1.1.1 agar tidak terkena cache lama GitHub Pages.

$ErrorActionPreference = 'Stop'

$principal = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Jalankan PowerShell sebagai Administrator.'
}

$userProfile = $env:USERPROFILE
$script = Join-Path $userProfile 'start-billing.ps1'
$token = Join-Path $userProfile '.cloudflared\tunnel-token.txt'

if (-not (Test-Path $script)) { throw "Script tidak ditemukan: $script" }
if (-not (Test-Path $token)) { throw "Token tunnel tidak ditemukan: $token" }

$action = New-ScheduledTaskAction `
    -Execute 'powershell.exe' `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
$trigger = New-ScheduledTaskTrigger -AtStartup

Register-ScheduledTask `
    -TaskName 'Kaliwarunet Billing Boot' `
    -Action $action `
    -Trigger $trigger `
    -User 'SYSTEM' `
    -RunLevel Highest `
    -Force | Out-Null

Set-DnsClientServerAddress -InterfaceAlias 'Ethernet' -ServerAddresses @('1.1.1.1', '8.8.8.8', '17.17.17.17')
Clear-DnsClientCache

Write-Host 'SELESAI.'
Write-Host 'Scheduled task: Kaliwarunet Billing Boot (AtStartup, SYSTEM)'
Write-Host 'DNS Ethernet: 1.1.1.1, 8.8.8.8, 17.17.17.17'
Write-Host ''
Write-Host 'Cek setelah ini:'
Write-Host '  Get-ScheduledTask -TaskName "Kaliwarunet Billing Boot"'
Write-Host '  Resolve-DnsName kaliwarunet.my.id -Type A'
