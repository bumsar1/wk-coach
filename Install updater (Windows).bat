@echo off
rem One-time setup on Windows: after this, "Update now" in WK Coach updates it by itself.
rem Double-click it. If Windows warns about it: More info, then Run anyway.
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\install-updater.ps1" -Dir "%~dp0."
echo.
pause
