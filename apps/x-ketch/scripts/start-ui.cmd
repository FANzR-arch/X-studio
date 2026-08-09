@echo off
cd /d "%~dp0.."
where npm.cmd >nul 2>nul
if errorlevel 1 (
  echo npm.cmd was not found. Please install Node.js 24+ first.
  pause
  exit /b 1
)

start "" powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0open-edge.ps1"
npm.cmd run ui
