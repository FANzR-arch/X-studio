param(
  [string]$Url = "https://x.com/home",
  [switch]$Console
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $root "logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logPath = Join-Path $logDir "open-xketch.log"

function Write-LaunchLog {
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

function Install-XKetchProtocol {
  $installer = Join-Path $PSScriptRoot "install-xketch-protocol.ps1"
  if (-not (Test-Path $installer)) {
    Write-LaunchLog "protocol installer missing: $installer"
    return
  }

  try {
    & $installer *> $null
    Write-LaunchLog "protocol registered"
  } catch {
    Write-LaunchLog "protocol registration failed: $($_.Exception.Message)"
  }
}

function Start-XKetchService {
  $starter = Join-Path $PSScriptRoot "xketch-protocol-start.ps1"
  if (-not (Test-Path $starter)) {
    throw "Service starter not found: $starter"
  }
  & $starter "xketch://start"
}

function Wait-XKetchService {
  param([int]$TimeoutSeconds = 12)
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if (Test-XKetchService) {
      return $true
    }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

function Open-EdgeUrl {
  param([string]$TargetUrl)
  $opener = Join-Path $PSScriptRoot "open-edge.ps1"
  if (Test-Path $opener) {
    & $opener -Url $TargetUrl -DelaySeconds 0
    return
  }
  Start-Process -FilePath $TargetUrl
}

$targetUrl = if ($Console) { "http://127.0.0.1:3040" } else { $Url }
Write-LaunchLog "open invoked: $targetUrl"

Install-XKetchProtocol

if (-not (Test-XKetchService)) {
  Write-LaunchLog "service not running; starting hidden service"
  Start-XKetchService
}

if (-not (Wait-XKetchService)) {
  throw "X Ketch service did not start. Check logs\protocol-start.log and logs\server-*.log."
}

Write-LaunchLog "service ready; opening Edge: $targetUrl"
Open-EdgeUrl -TargetUrl $targetUrl
