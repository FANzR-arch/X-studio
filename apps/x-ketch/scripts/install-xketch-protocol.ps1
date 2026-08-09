$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$launcher = Join-Path $PSScriptRoot "xketch-protocol-start.ps1"
$key = "HKCU:\Software\Classes\xketch"
$commandKey = Join-Path $key "shell\open\command"
$command = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "{0}" "%1"' -f $launcher

if (-not (Test-Path $launcher)) {
  throw "Launcher script not found: $launcher"
}

New-Item -Path $key -Force | Out-Null
Set-ItemProperty -Path $key -Name "(default)" -Value "URL:X Ketch Protocol"
New-ItemProperty -Path $key -Name "URL Protocol" -Value "" -PropertyType String -Force | Out-Null

New-Item -Path $commandKey -Force | Out-Null
Set-ItemProperty -Path $commandKey -Name "(default)" -Value $command

Write-Host "Registered xketch:// protocol"
Write-Host $command
Write-Host "Root: $root"
