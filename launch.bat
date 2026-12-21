@echo off
title Matrix Dashboard Desktop App
cd /d "%~dp0"

powershell -NoProfile -Command "$conn = Test-NetConnection -ComputerName 127.0.0.1 -Port 4190 -WarningAction SilentlyContinue; if (-not $conn.TcpTestSucceeded) { Start-Process -FilePath 'node' -ArgumentList 'server.js' -WorkingDirectory '%~dp0' -WindowStyle Hidden; Start-Sleep -Milliseconds 800 }"

set "CHROME_EXE=C:\Program Files\Google\Chrome\Application\chrome.exe"
if exist "%CHROME_EXE%" (
  start "" "%CHROME_EXE%" "--app=http://127.0.0.1:4190/"
) else (
  start "" "http://127.0.0.1:4190/"
)
