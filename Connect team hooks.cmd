@echo off
rem Makes each team run the courier when its Claude Code session finishes a reply.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js was not found. See README.md, step 1. & pause & exit /b 1)
node install-team-hooks.mjs
echo.
pause
