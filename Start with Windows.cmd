@echo off
rem Makes the courier start by itself, with no window, every time you sign in to Windows,
rem and starts it now. Undo with "Stop starting with Windows.cmd".
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js was not found. See README.md, step 1. & pause & exit /b 1)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$q=[char]34; $s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup')+'\Ebook courier.lnk'); $s.TargetPath='wscript.exe'; $s.Arguments=$q+'%~dp0courier-background.vbs'+$q; $s.WorkingDirectory='%~dp0'; $s.Description='Ebook courier'; $s.Save()"
if errorlevel 1 (echo Could not add the courier to Windows startup. & pause & exit /b 1)

wscript.exe "%~dp0courier-background.vbs"
echo.
echo Done. The courier is running in the background now, and it will start by itself
echo every time you sign in. It carries each handoff about 20 seconds after a team finishes.
echo To see what it did, double-click "Open book log.cmd".
echo.
pause
