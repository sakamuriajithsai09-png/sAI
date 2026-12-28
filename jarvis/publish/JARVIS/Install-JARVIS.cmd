@echo off
rem JARVIS setup: checks Node.js and Python 3, saves the Gemini key, makes a shortcut and starts JARVIS.
title JARVIS Setup
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-JARVIS.ps1"
if errorlevel 1 pause
exit /b 0
