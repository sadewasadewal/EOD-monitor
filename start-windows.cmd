@echo off
setlocal
cd /d "%~dp0"
call npm.cmd start
set "exitCode=%errorlevel%"
if not "%exitCode%"=="0" pause
exit /b %exitCode%
