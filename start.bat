@echo off
title NightCode

cd /d "%~dp0" || exit /b 1
where bun >nul 2>&1 || (
  echo Install Bun and add it to PATH before starting NightCode.
  exit /b 1
)

echo Starting NightCode...
echo.

:: Start server in a new window
start "NightCode Server" cmd /k "bun run dev:server"

:: Give server a moment to boot
timeout /t 2 /nobreak >nul

:: Start CLI in a new window
start "NightCode CLI" cmd /k "bun run dev:cli"

echo Both processes started.
echo  - Server: http://localhost:3000
echo  - CLI:    check the NightCode CLI window
echo.
pause
