@echo off
chcp 65001 >nul
cd /d "%~dp0"
setlocal

set "DATA_DIR=E:\quant-data"

echo ==========================================
echo   A股 1 分钟行情采集器
echo   数据目录 : %DATA_DIR%
echo   采集时段 : 周一至周五 9:30-11:30 / 13:00-15:00
echo   收盘固化 : 15:05 自动补最后一分钟并压缩归档
echo   关闭窗口或按 Ctrl+C 即停止采集
echo ==========================================
echo.

rem ---------- 检查 Node.js ----------
set "NODE="
where node >nul 2>nul
if not errorlevel 1 set "NODE=node"
if not defined NODE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "NODE=%ProgramFiles(x86)%\nodejs\node.exe"
if not defined NODE (
  echo [错误] 未找到 Node.js，请先安装 LTS 版本后再双击本文件。
  start "" "https://nodejs.org/zh-cn/download/"
  pause
  exit /b 1
)

rem ---------- 准备数据目录 ----------
if not exist "%DATA_DIR%" mkdir "%DATA_DIR%" 2>nul
if not exist "%DATA_DIR%" (
  echo [错误] 无法创建 %DATA_DIR%，请确认 E 盘存在且可写。
  pause
  exit /b 1
)

rem ---------- 周末不采集，只做数据体检 ----------
set "DOW="
for /f %%i in ('powershell -NoProfile -Command "(Get-Date).DayOfWeek.value__"') do set "DOW=%%i"
if "%DOW%"=="0" goto weekend
if "%DOW%"=="6" goto weekend

:run
"%NODE%" collector.js --data-dir "%DATA_DIR%" %*
echo.
echo 采集器已退出，10 秒后自动重启；按 Ctrl+C 可彻底停止。
timeout /t 10 /nobreak >nul
goto run

:weekend
echo 今天是周末，没有交易数据，不启动采集。
echo 下面是最新数据体检结果：
echo.
"%NODE%" collector.js --data-dir "%DATA_DIR%" --verify --verify-days 10
echo.
pause
exit /b 0
