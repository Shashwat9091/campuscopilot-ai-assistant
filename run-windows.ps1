$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendPath = Join-Path $ProjectRoot "backend"
$FrontendPath = Join-Path $ProjectRoot "frontend"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "Node.js is not installed or not available in PATH." -ForegroundColor Red
    Write-Host "Install the Node.js LTS version, reopen PowerShell, and run this script again."
    exit 1
}

if (-not (Test-Path (Join-Path $BackendPath ".env"))) {
    Write-Host "backend\.env is missing. Run .\setup-windows.ps1 first." -ForegroundColor Red
    exit 1
}

if (-not (Test-Path (Join-Path $FrontendPath ".env"))) {
    Write-Host "frontend\.env is missing. Run .\setup-windows.ps1 first." -ForegroundColor Red
    exit 1
}

$BackendCommand = "Set-Location '$BackendPath'; if (-not (Test-Path node_modules)) { npm.cmd install }; npm.cmd run dev"
$FrontendCommand = "Set-Location '$FrontendPath'; if (-not (Test-Path node_modules)) { npm.cmd install }; npm.cmd run dev"

Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-Command", $BackendCommand
Start-Sleep -Seconds 2
Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-Command", $FrontendCommand

Write-Host "Started backend and frontend in two PowerShell windows." -ForegroundColor Green
Write-Host "After both show that they are running, open http://localhost:5173"
