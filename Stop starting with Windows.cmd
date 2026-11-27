@echo off
rem Removes the courier from Windows startup and stops it if it is running.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "Remove-Item -LiteralPath ([Environment]::GetFolderPath('Startup')+'\Ebook courier.lnk') -ErrorAction SilentlyContinue"
node courier.mjs stop
echo The courier no longer starts with Windows.
timeout /t 4 >nul
