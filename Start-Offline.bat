@echo off
setlocal
cd /d "%~dp0"

if exist "dist\index.html" (
  echo Opening offline YouTube Manager...
  start "" "dist\index.html"
  exit /b 0
)

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed.
  echo Either download "YouTube-Manager-Offline.html" from Settings in the web app,
  echo or install Node.js LTS from https://nodejs.org/ and run this file again.
  pause
  exit /b 1
)

if not exist "node_modules\vite\package.json" (
  echo Installing dependencies ^(first time only^)...
  call npm install
  if errorlevel 1 (
    echo Retrying dependency install with --legacy-peer-deps...
    call npm install --legacy-peer-deps
    if errorlevel 1 (
      echo npm install failed.
      pause
      exit /b 1
    )
  )
)

echo Building single-file offline app...
call npm run build
if errorlevel 1 (
  echo Build failed.
  pause
  exit /b 1
)

if exist "dist\index.html" (
  echo Opening dist\index.html...
  start "" "dist\index.html"
) else (
  echo dist\index.html was not generated.
  pause
  exit /b 1
)
