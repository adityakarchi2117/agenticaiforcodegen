@echo off
title NightCode

set BUN=C:\Users\ADITYA\.bun\bin\bun.exe

echo Starting NightCode...
echo.

:: Start server in a new window
start "NightCode Server" cmd /k "%BUN% run dev:server"

:: Give server a moment to boot
timeout /t 2 /nobreak >nul

:: Start CLI in a new window
start "NightCode CLI" cmd /k "%BUN% run dev:cli"

echo Both processes started.
echo  - Server: http://localhost:3000
echo  - CLI:    check the NightCode CLI window
echo.
pause
