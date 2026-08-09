$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $root "logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$logPath = Join-Path $logDir "server-$stamp.log"

Set-Location $root
$env:PORT = "3040"

try {
  & npm.cmd run ui *>&1 | Tee-Object -FilePath $logPath
} catch {
  $_ | Out-File -FilePath $logPath -Append -Encoding utf8
  throw
}
