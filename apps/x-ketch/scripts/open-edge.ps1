param(
  [string]$Url = "http://127.0.0.1:3040",
  [int]$DelaySeconds = 2
)

if ($DelaySeconds -gt 0) {
  Start-Sleep -Seconds $DelaySeconds
}

$roots = @(${env:ProgramFiles(x86)}, $env:ProgramFiles) | Where-Object { $_ }
$edgePaths = $roots | ForEach-Object { Join-Path $_ "Microsoft\Edge\Application\msedge.exe" }
$edge = $edgePaths | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($edge) {
  Start-Process -FilePath $edge -ArgumentList @($Url)
} else {
  Start-Process -FilePath "microsoft-edge:$Url"
}
