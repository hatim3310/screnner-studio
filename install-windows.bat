@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-windows.ps1"
if %ERRORLEVEL% neq 0 (
    echo.
    echo Installation failed with code %ERRORLEVEL%.
    pause
    exit /b %ERRORLEVEL%
)
pause
