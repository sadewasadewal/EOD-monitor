$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

function Refresh-Path {
  $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = "$machinePath;$userPath;C:\Program Files\nodejs;C:\Program Files\Tesseract-OCR"
}

function Install-WingetPackage {
  param(
    [Parameter(Mandatory = $true)][string]$Id,
    [string]$Version
  )

  $wingetArgs = @(
    'install', '--id', $Id, '--exact',
    '--accept-package-agreements', '--accept-source-agreements'
  )
  if ($Version) {
    $wingetArgs += @('--version', $Version)
  }

  & winget @wingetArgs
  if ($LASTEXITCODE -ne 0) {
    throw "winget failed to install $Id (exit code $LASTEXITCODE)."
  }
  Refresh-Path
}

if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
  throw 'winget is required. Update App Installer from Microsoft Store, then rerun this script.'
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Install-WingetPackage -Id 'OpenJS.NodeJS' -Version '24.16.0'
}
if (-not (Get-Command py -ErrorAction SilentlyContinue)) {
  Install-WingetPackage -Id 'Python.Python.3.14'
}
if (-not (Get-Command tesseract -ErrorAction SilentlyContinue)) {
  Install-WingetPackage -Id 'UB-Mannheim.TesseractOCR'
}
if (-not (Test-Path 'C:\Program Files\Google\Chrome\Application\chrome.exe')) {
  Install-WingetPackage -Id 'Google.Chrome'
}

Refresh-Path

$nodeVersion = (& node --version).Trim()
if ($nodeVersion -notmatch '^v24\.') {
  throw "Node.js 24.x is required; found $nodeVersion. Install Node.js 24.x and rerun."
}
if (-not (Get-Command tesseract -ErrorAction SilentlyContinue)) {
  throw 'Tesseract was not found on PATH. Reopen PowerShell and rerun setup.'
}

if (-not (Test-Path '.venv\Scripts\python.exe')) {
  & py -3 -m venv .venv
  if ($LASTEXITCODE -ne 0) {
    throw "Python virtual environment creation failed (exit code $LASTEXITCODE)."
  }
}

& npm.cmd ci
if ($LASTEXITCODE -ne 0) {
  throw "npm dependency installation failed (exit code $LASTEXITCODE)."
}
& .\.venv\Scripts\python.exe -m pip install -r requirements.txt
if ($LASTEXITCODE -ne 0) {
  throw "Python dependency installation failed (exit code $LASTEXITCODE)."
}

if (-not (Test-Path '.env')) {
  Copy-Item '.env.example' '.env'
  Write-Host 'Created .env with safe test-mode defaults.'
}

& npm.cmd test
if ($LASTEXITCODE -ne 0) {
  throw "Project tests failed (exit code $LASTEXITCODE)."
}

Write-Host ''
Write-Host 'Setup complete. Review README.md before enabling production monitoring.'
Write-Host 'Run .\start-windows.cmd to start the app.'
