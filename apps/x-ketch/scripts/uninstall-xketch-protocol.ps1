$ErrorActionPreference = "Stop"

$key = "HKCU:\Software\Classes\xketch"

if (Test-Path $key) {
  Remove-Item -Path $key -Recurse -Force
  Write-Host "Removed xketch:// protocol registration"
} else {
  Write-Host "xketch:// protocol registration was not found"
}
