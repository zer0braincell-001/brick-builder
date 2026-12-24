@echo off
title Brick Builder
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js belum terpasang. Unduh di https://nodejs.org & pause & exit /b 1)
if not defined PORT set PORT=5178
start "" cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:%PORT%"
node server.mjs
pause
