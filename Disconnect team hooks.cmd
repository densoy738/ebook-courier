@echo off
cd /d "%~dp0"
node install-team-hooks.mjs --remove
echo.
pause
