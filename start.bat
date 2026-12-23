@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Tempo needs Node.js. Install the LTS version from https://nodejs.org and run this again.
  pause
  exit /b 1
)
start "" /b cmd /c "timeout /t 2 >nul & start http://localhost:4820"
node server.mjs
pause
