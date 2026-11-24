@echo off
rem Looks only: shows what is ready, blocked or would be carried. Copies and logs nothing.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js was not found. See README.md, step 1. & pause & exit /b 1)
node courier.mjs check
echo.
pause
