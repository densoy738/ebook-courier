@echo off
rem Starts the courier in its own minimized window and opens the book log.
rem To stop it: double-click "Stop courier.cmd", or close the "Ebook courier" window.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js was not found. See README.md, step 1. & pause & exit /b 1)
start "Ebook courier" /min cmd /k node courier.mjs watch --open
