@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo.
  echo [RUSHPOINT] Node.js 24+ was not found on PATH.
  echo Install Node.js 24 from https://nodejs.org/ and reopen this file.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo.
  echo [RUSHPOINT] Dependencies are missing.
  echo Run first-time setup in this folder while online:
  echo   npm ci
  echo   npm run build
  echo.
  pause
  exit /b 1
)

if not exist "dist\server\server\index.js" (
  echo.
  echo [RUSHPOINT] Production server build is missing.
  echo Run: npm run build
  echo.
  pause
  exit /b 1
)

if not exist "dist\client\index.html" (
  echo.
  echo [RUSHPOINT] Production client build is missing.
  echo Run: npm run build
  echo.
  pause
  exit /b 1
)

echo Starting RUSHPOINT LAN server (offline mode)...
node "dist\server\server\index.js" --lan %*
if errorlevel 1 (
  echo.
  echo [RUSHPOINT] Server exited with an error.
  pause
)
