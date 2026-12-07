@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-source.ps1" %*
set "ivs_result=%errorlevel%"
if not "%ivs_result%"=="0" (
  echo.
  echo Image Vibe Seeker could not start. See the message above.
  pause
)
exit /b %ivs_result%
