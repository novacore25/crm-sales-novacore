@echo off
setlocal
title Update CoreDesk WA Extension

echo ========================================================
echo   CoreDesk Sales WA Extension - Auto Updater
echo ========================================================
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference = 'Stop';" ^
  "$baseUrl = 'https://raw.githubusercontent.com/novacore25/crm-sales-novacore/main/wa-extension';" ^
  "$dir = (Get-Location).Path;" ^
  "$iconsDir = Join-Path $dir 'icons';" ^
  "if (-not (Test-Path $iconsDir)) { New-Item -ItemType Directory -Path $iconsDir | Out-Null };" ^
  "$files = @('manifest.json','background.js','content.js','content.css','tiktok-scraper.js','sidepanel.html','sidepanel.css','sidepanel.js','icons/icon16.png','icons/icon48.png','icons/icon128.png','UPDATE-EXT.bat');" ^
  "foreach ($f in $files) {" ^
  "  $url = \"$baseUrl/$f?t=$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())\";" ^
  "  $dest = Join-Path $dir $f;" ^
  "  Write-Host \"Downloading $f ...\";" ^
  "  Invoke-WebRequest -Uri $url -OutFile $dest -UseBasicParsing;" ^
  "};" ^
  "Write-Host '';" ^
  "Write-Host 'Selesai! Buka chrome://extensions lalu klik ikon Reload (↻) pada CoreDesk Sales WA Extension.' -ForegroundColor Green;"

echo.
pause
