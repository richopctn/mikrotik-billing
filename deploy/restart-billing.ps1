# Hentikan instance billing lama di port 3000, lalu jalankan build terbaru.
# Otomatis meminta elevate ke Administrator bila PowerShell belum elevated.

$ErrorActionPreference = 'Stop'

$principal = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $scriptPath = $MyInvocation.MyCommand.Path
    Start-Process -FilePath 'powershell.exe' `
        -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$scriptPath`"" `
        -Verb RunAs | Out-Null
    exit 0
}

$project = Split-Path -Parent $PSScriptRoot
$node = 'C:\Program Files\nodejs\node.exe'
$log = Join-Path $env:USERPROFILE 'billing-startup.log'

Set-Location $project

$conn = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue
if ($conn) {
    foreach ($processId in ($conn.OwningProcess | Sort-Object -Unique)) {
        Add-Content -Path $log -Value "$(Get-Date -Format o) Menghentikan billing lama PID $processId"
        Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Seconds 2
}

Add-Content -Path $log -Value "$(Get-Date -Format o) Menjalankan billing terbaru dari $project"
Start-Process -FilePath $node -ArgumentList 'dist/server.js' -WorkingDirectory $project -WindowStyle Hidden

Write-Host 'Billing direstart. Cek: http://127.0.0.1:3000/api/settings/status'
