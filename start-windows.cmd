@echo off
setlocal
cd /d "%~dp0"
if not exist "node_modules\dotenv\package.json" (
  echo Project dependencies are missing. Run setup-windows.ps1 before starting the monitor.
  set "exitCode=1"
  goto :finish
)
call node src\index.js
set "exitCode=%errorlevel%"
if not "%exitCode%"=="0" pause
:finish
exit /b %exitCode%
