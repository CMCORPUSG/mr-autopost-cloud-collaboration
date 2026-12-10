@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\local-demo.ps1" -Action StartOfficial
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo Operation failed. See the message above.
pause
exit /b %RC%
