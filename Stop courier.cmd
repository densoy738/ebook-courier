@echo off
cd /d "%~dp0"
node courier.mjs stop
timeout /t 3 >nul
