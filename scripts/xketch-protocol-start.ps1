param(
  [string]$Url = "xketch://start"
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $root "logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logPath = Join-Path $logDir "protocol-start.log"

function Write-ProtocolLog {
  param([string]$Message)
  $line = "[{0}] {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Message
  Add-Content -Path $logPath -Value $line -Encoding utf8
}

function Test-XKetchService {
  try {
    $response = Invoke-WebRequest -Uri "http://127.0.0.1:3040/api/state" -UseBasicParsing -TimeoutSec 1
    return $response.StatusCode -eq 200
  } catch {
    return $false
  }
}

Write-ProtocolLog "protocol invoked: $Url"

if (Test-XKetchService) {
  Write-ProtocolLog "service already running"
  exit 0
}

$serverScript = Join-Path $PSScriptRoot "xketch-server.ps1"
Write-ProtocolLog "starting service through $serverScript"

Start-Process -FilePath "powershell.exe" `
  -WorkingDirectory $root `
  -WindowStyle Hidden `
  -ArgumentList @(
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    $serverScript
  )

Start-Sleep -Seconds 1

if (Test-XKetchService) {
  Write-ProtocolLog "service started"
} else {
  Write-ProtocolLog "service start requested; still waiting"
}
