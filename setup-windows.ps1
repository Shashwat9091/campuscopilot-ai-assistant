$ErrorActionPreference = "Stop"

$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendEnvPath = Join-Path $ProjectRoot "backend\.env"
$FrontendEnvPath = Join-Path $ProjectRoot "frontend\.env"

function ConvertTo-PlainText([Security.SecureString]$SecureValue) {
    $Ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($SecureValue)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($Ptr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($Ptr) }
}

function Read-RequiredValue([string]$Prompt) {
    $Value = Read-Host $Prompt
    if ([string]::IsNullOrWhiteSpace($Value)) { throw "$Prompt cannot be empty." }
    return $Value.Trim()
}

function Read-RequiredSecret([string]$Prompt) {
    $SecureValue = Read-Host $Prompt -AsSecureString
    $Value = ConvertTo-PlainText $SecureValue
    if ([string]::IsNullOrWhiteSpace($Value)) { throw "$Prompt cannot be empty." }
    return $Value.Trim()
}

function New-RandomSecret([int]$BytesCount = 48) {
    $Bytes = New-Object byte[] $BytesCount
    $Rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $Rng.GetBytes($Bytes) } finally { $Rng.Dispose() }
    return [Convert]::ToBase64String($Bytes)
}

function Write-Utf8NoBom([string]$Path, [string]$Content) {
    $Encoding = New-Object System.Text.UTF8Encoding($false)
    [IO.File]::WriteAllText($Path, $Content, $Encoding)
}

Write-Host ""
Write-Host "CampusCopilot PostgreSQL + OAuth setup" -ForegroundColor Cyan
Write-Host "Secrets are written only to backend\.env on this computer." -ForegroundColor Yellow
Write-Host ""

$DatabaseUrl = Read-RequiredSecret "Paste PostgreSQL DATABASE_URL (input is hidden)"
$GoogleClientId = Read-RequiredValue "Paste Google OAuth Client ID"
$GoogleClientSecret = Read-RequiredSecret "Paste Google OAuth Client Secret (input is hidden)"
$GeminiApiKey = Read-RequiredSecret "Paste Gemini API key (input is hidden)"

$FrontendUrl = Read-Host "Frontend URL [http://localhost:5173]"
if ([string]::IsNullOrWhiteSpace($FrontendUrl)) { $FrontendUrl = "http://localhost:5173" }
$FrontendUrl = $FrontendUrl.TrimEnd('/')

$BackendUrl = Read-Host "Backend URL [http://localhost:5000]"
if ([string]::IsNullOrWhiteSpace($BackendUrl)) { $BackendUrl = "http://localhost:5000" }
$BackendUrl = $BackendUrl.TrimEnd('/')

$TokenEncryptionKey = New-RandomSecret 64
$RedirectUri = "$BackendUrl/auth/google/callback"

$BackendEnv = @"
PORT=5000
NODE_ENV=development
FRONTEND_URL=$FrontendUrl
FRONTEND_URLS=
BACKEND_URL=$BackendUrl
APP_TIMEZONE=Asia/Kolkata

DATABASE_URL=$DatabaseUrl
DATABASE_SSL=
TOKEN_ENCRYPTION_KEY=$TokenEncryptionKey

GOOGLE_CLIENT_ID=$GoogleClientId
GOOGLE_CLIENT_SECRET=$GoogleClientSecret
GOOGLE_REDIRECT_URI=$RedirectUri

AI_PROVIDER=gemini
AI_FALLBACK_TO_MOCK=false
GEMINI_API_KEY=$GeminiApiKey
GEMINI_MODEL=gemini-3.5-flash

OPENAI_API_KEY=
OPENAI_MODEL=gpt-4o-mini

GMAIL_SYNC_QUERY=newer_than:15d
GMAIL_MAX_RESULTS=30
GMAIL_FETCH_CONCURRENCY=10
AI_EMAIL_BATCH_SIZE=15
AI_BATCH_DELAY_MS=12500
"@

$FrontendEnv = "VITE_API_URL=$BackendUrl`r`n"
Write-Utf8NoBom $BackendEnvPath $BackendEnv
Write-Utf8NoBom $FrontendEnvPath $FrontendEnv

Write-Host ""
Write-Host "Configuration completed." -ForegroundColor Green
Write-Host "Created: $BackendEnvPath"
Write-Host "Created: $FrontendEnvPath"
Write-Host ""
Write-Host "Google Cloud settings:" -ForegroundColor Cyan
Write-Host "Authorized JavaScript origin: $FrontendUrl"
Write-Host "Authorized redirect URI:      $RedirectUri"
Write-Host ""
Write-Host "Next: run .\run-windows.ps1" -ForegroundColor Green
