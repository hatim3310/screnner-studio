#Requires -Version 5.1
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RootDir

if (-not (Test-Path (Join-Path $RootDir "dist-server\server\index.js")) -or -not (Test-Path (Join-Path $RootDir "dist-client\index.html"))) {
    Write-Host "[SCRENNER] Production build missing. Building now..." -ForegroundColor Cyan
    npm run build
}

$DataDir = Join-Path $RootDir ".screnner"
$BootFile = Join-Path $DataDir "bootstrap.url"
if (Test-Path $BootFile) {
    Remove-Item $BootFile -Force -ErrorAction SilentlyContinue
}

$env:NODE_ENV = "production"
if (-not $env:SCRENNER_PORT) {
    $env:SCRENNER_PORT = "4177"
}

Write-Host "[SCRENNER] Starting zero-trust local capture server on 127.0.0.1:$($env:SCRENNER_PORT)..." -ForegroundColor Cyan
$serverProc = Start-Process -FilePath "node" -ArgumentList "dist-server\server\index.js" -WorkingDirectory $RootDir -PassThru -NoNewWindow

# Wait for one-time bootstrap URL
$bootstrapUrl = $null
for ($i = 0; $i -lt 50; $i++) {
    if ($serverProc.HasExited) {
        Write-Host "[ERROR] SCRENNER server exited unexpectedly (code $($serverProc.ExitCode))." -ForegroundColor Red
        exit 1
    }
    if (Test-Path $BootFile) {
        $content = (Get-Content $BootFile -Raw -ErrorAction SilentlyContinue).Trim()
        if ($content -match '^http://127\.0\.0\.1:\d+/auth/bootstrap\?token=') {
            $bootstrapUrl = $content
            Remove-Item $BootFile -Force -ErrorAction SilentlyContinue
            break
        }
    }
    Start-Sleep -Milliseconds 250
}

if (-not $bootstrapUrl) {
    Write-Host "[WARN] Timed out waiting for bootstrap URL. Opening loopback root..." -ForegroundColor Yellow
    $bootstrapUrl = "http://127.0.0.1:$($env:SCRENNER_PORT)/"
}

# Prefer native desktop app window mode via Edge or Chrome on Windows
$appBrowser = @(
    "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    "C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    "C:\Program Files\Google\Chrome\Application\chrome.exe",
    "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($appBrowser) {
    Start-Process -FilePath $appBrowser -ArgumentList "--app=$bootstrapUrl", "--window-size=1480,940"
} else {
    Start-Process $bootstrapUrl
}

Write-Host "[SCRENNER] Studio launched. Keep this window open while using SCRENNER (Press Ctrl+C to stop)." -ForegroundColor Green
Wait-Process -Id $serverProc.Id
