@echo off
rem One pass: carries every finished handoff, then stops.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js was not found. See README.md, step 1. & pause & exit /b 1)
node courier.mjs run
echo.
pause
