@echo off
rem JARVIS launcher: starts the tray app (agent + console + global hotkey) with no console window.
title JARVIS
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto nonode
set "PYW="
python -c "import sys; sys.exit(0 if sys.version_info[0]==3 else 1)" >nul 2>nul
if not errorlevel 1 set "PYW=pythonw"
if defined PYW goto launch
py -3 -c "import sys; sys.exit(0 if sys.version_info[0]==3 else 1)" >nul 2>nul
if not errorlevel 1 set "PYW=pyw -3"
if defined PYW goto launch
echo Python 3 is not installed. Install Python 3 from https://www.python.org and run this file again.
pause
exit /b 1
:nonode
echo Node.js is not installed. Install Node.js 20 or newer from https://nodejs.org and run this file again.
pause
exit /b 1
:launch
start "" %PYW% "%~dp0agent\tray.py"
exit /b 0
