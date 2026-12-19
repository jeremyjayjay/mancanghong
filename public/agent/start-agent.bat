@echo off
chcp 65001 >nul
cd /d "%~dp0"
setlocal

rem ===== config =====
set "DATA_DIR=E:\quant-data"
set "QUANT_DATA_DIR=E:\quant-data"
set "AGENT_TOKEN=qa7f3k9m2x5v8s1t4r6b0c3d"
set "AGENT_PORT=8787"
rem ==================

echo ==========================================
echo  Quant minute data - one click start
echo  Data dir: %DATA_DIR%
echo ==========================================
echo.

echo [1/5] Checking Node.js ...
set "NODE="
where node >nul 2>nul
if not errorlevel 1 set "NODE=node"
if not defined NODE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE (
  echo   Node.js not found. Trying winget install ...
  where winget >nul 2>nul
  if errorlevel 1 (
    echo   winget not available. Please install Node.js LTS manually:
    echo   https://nodejs.org/en/download
    start "" "https://nodejs.org/en/download"
    pause
    exit /b 1
  )
  winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
  if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
)
if not defined NODE (
  echo   Node.js install started. Re-run this file after it finishes.
  pause
  exit /b 1
)
echo   Node: %NODE%

echo [2/5] Preparing data dir ...
if not exist "%DATA_DIR%" mkdir "%DATA_DIR%"
if not exist "%DATA_DIR%" (
  echo   Cannot create %DATA_DIR% - check drive E and permissions.
  pause
  exit /b 1
)
echo   OK: %DATA_DIR%

echo [3/5] Starting collector ...
start "collector" cmd /k %NODE% collector.js --data-dir "E:\quant-data"
timeout /t 2 >nul

echo [4/5] Starting local data service ...
start "datasrv" cmd /k %NODE% datasrv.js --data-dir "E:\quant-data" --token "%AGENT_TOKEN%" --port %AGENT_PORT%
timeout /t 2 >nul

echo [5/5] Checking cloudflared ...
set "CF="
where cloudflared >nul 2>nul
if not errorlevel 1 set "CF=cloudflared"
if not defined CF if exist "%LOCALAPPDATA%\Microsoft\WinGet\Links\cloudflared.exe" set "CF=%LOCALAPPDATA%\Microsoft\WinGet\Links\cloudflared.exe"
if not defined CF if exist "%ProgramFiles%\cloudflared\cloudflared.exe" set "CF=%ProgramFiles%\cloudflared\cloudflared.exe"
if not defined CF (
  where winget >nul 2>nul
  if not errorlevel 1 (
    echo   Installing cloudflared, this may take 1-2 minutes ...
    winget install -e --id Cloudflare.cloudflared --accept-source-agreements --accept-package-agreements
    if exist "%LOCALAPPDATA%\Microsoft\WinGet\Links\cloudflared.exe" set "CF=%LOCALAPPDATA%\Microsoft\WinGet\Links\cloudflared.exe"
    if not defined CF if exist "%ProgramFiles%\cloudflared\cloudflared.exe" set "CF=%ProgramFiles%\cloudflared\cloudflared.exe"
  )
)
if defined CF (
  start "tunnel" cmd /k %CF% tunnel --url http://localhost:%AGENT_PORT%
) else (
  echo   cloudflared missing. Local collection still works.
  echo   Install: winget install -e --id Cloudflare.cloudflared
)

echo.
echo ==========================================
echo  Started 3 windows:
echo   1) collector - collects full market every minute
echo   2) datasrv   - local port %AGENT_PORT% for cloud read
echo   3) tunnel    - prints https://xxxx.trycloudflare.com
echo.
echo  Send the https:// address from the tunnel window to the assistant.
echo  Local check: http://127.0.0.1:8787/health
echo ==========================================
pause
