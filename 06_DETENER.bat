@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\06_detener.ps1" %*
set "EXITCODE=%ERRORLEVEL%"
if not "%EXITCODE%"=="0" (
  echo.
  echo [ERROR] No se pudo completar la detencion (codigo %EXITCODE%). Revisa el mensaje anterior.
)
echo.
pause
exit /b %EXITCODE%
