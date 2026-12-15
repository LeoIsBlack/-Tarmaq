@echo off
cd /d "%~dp0"
echo Building Tarmaq app for Android and TSD...
call npm.cmd run build:android
pause
