#Requires -Version 5.1
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RootDir

Write-Host ""
Write-Host "==================================================================" -ForegroundColor DarkGray
Write-Host "  SCRENNER STUDIO — WINDOWS INSTALLER" -ForegroundColor White
Write-Host "==================================================================" -ForegroundColor DarkGray
Write-Host ""

# 1. Verify Node.js >= 22.5
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
    Write-Host "[ERROR] Node.js is not installed on this PC." -ForegroundColor Red
    Write-Host "Install Node.js 22+ LTS with:" -ForegroundColor Yellow
    Write-Host "  winget install OpenJS.NodeJS.LTS" -ForegroundColor Cyan
    exit 1
}

$nodeVersionRaw = (node -v).TrimStart('v')
$nodeVersion = [Version]$nodeVersionRaw
$minVersion = [Version]"22.5.0"
if ($nodeVersion -lt $minVersion) {
    Write-Host "[ERROR] Node.js v$nodeVersionRaw detected. SCRENNER requires Node.js >= v22.5.0." -ForegroundColor Red
    Write-Host "Upgrade with: winget upgrade OpenJS.NodeJS.LTS" -ForegroundColor Yellow
    exit 1
}
Write-Host "[OK] Node.js v$nodeVersionRaw detected." -ForegroundColor Green

# 2. Install npm packages
Write-Host "[1/4] Installing application dependencies..." -ForegroundColor Cyan
if (Test-Path (Join-Path $RootDir "package-lock.json")) {
    npm ci
} else {
    npm install
}

# 3. Install Playwright Chromium engine
Write-Host "[2/4] Ensuring isolated Chromium rendering engine is installed..." -ForegroundColor Cyan
npx playwright install chromium

# 4. Build production frontend & server
Write-Host "[3/4] Building production bundles..." -ForegroundColor Cyan
npm run build

# 5. Create Desktop & Start Menu shortcuts
Write-Host "[4/4] Creating Windows Desktop and Start Menu shortcuts..." -ForegroundColor Cyan
$wsh = New-Object -ComObject WScript.Shell
$launcherPath = Join-Path $RootDir "start-screnner.bat"

$desktopDir = [Environment]::GetFolderPath("Desktop")
$desktopShortcut = $wsh.CreateShortcut((Join-Path $desktopDir "SCRENNER Studio.lnk"))
$desktopShortcut.TargetPath = $launcherPath
$desktopShortcut.WorkingDirectory = $RootDir
$desktopShortcut.Description = "SCRENNER — Secure High-Resolution Responsive Screenshot Studio"
$desktopShortcut.Save()

$startMenuDir = Join-Path ([Environment]::GetFolderPath("Programs")) "SCRENNER Studio"
if (-not (Test-Path $startMenuDir)) {
    New-Item -ItemType Directory -Path $startMenuDir -Force | Out-Null
}
$startShortcut = $wsh.CreateShortcut((Join-Path $startMenuDir "SCRENNER Studio.lnk"))
$startShortcut.TargetPath = $launcherPath
$startShortcut.WorkingDirectory = $RootDir
$startShortcut.Description = "SCRENNER — Secure High-Resolution Responsive Screenshot Studio"
$startShortcut.Save()

Write-Host ""
Write-Host "==================================================================" -ForegroundColor DarkGray
Write-Host "  INSTALLATION COMPLETE" -ForegroundColor Green
Write-Host "  Launch anytime using the Desktop shortcut 'SCRENNER Studio'" -ForegroundColor White
Write-Host "  or run: .\start-screnner.bat" -ForegroundColor Cyan
Write-Host "==================================================================" -ForegroundColor DarkGray
Write-Host ""
