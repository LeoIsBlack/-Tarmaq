@echo off
cd /d "%~dp0"
echo Starting Tarmaq server...
start "" http://localhost:3000
node server/index.js
pause

