@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\04_iniciar.ps1" %*
set "EXITCODE=%ERRORLEVEL%"
if not "%EXITCODE%"=="0" (
  echo.
  echo [ERROR] MR AUTOPOST CLOUD no pudo iniciar (codigo %EXITCODE%). Revisa el diagnostico anterior.
)
echo.
pause
exit /b %EXITCODE%
