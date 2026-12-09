@echo off
rem Fetches the newest WK Coach from GitHub into this folder.
rem Your settings and logged mistakes live in Brave, not here, so nothing is lost.
cd /d "%~dp0"
if exist ".git" (
  git pull --ff-only && goto done
)
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference = 'Stop';" ^
  "$zip = Join-Path $env:TEMP 'wk-coach.zip'; $tmp = Join-Path $env:TEMP 'wk-coach-update';" ^
  "Invoke-WebRequest 'https://github.com/bumsar1/wk-coach/archive/refs/heads/master.zip' -OutFile $zip -UseBasicParsing;" ^
  "if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force };" ^
  "Expand-Archive $zip $tmp -Force;" ^
  "Copy-Item (Join-Path $tmp 'wk-coach-master\*') -Destination '%~dp0.' -Recurse -Force;" ^
  "Remove-Item $zip, $tmp -Recurse -Force"
if errorlevel 1 (
  echo.
  echo Could not download the update. Check your internet connection and try again.
  pause
  exit /b 1
)
:done
echo.
echo Done. Click "Load the new version" in WK Coach, or the reload arrow in brave://extensions.
pause
