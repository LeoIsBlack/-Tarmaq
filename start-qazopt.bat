@echo off
cd /d "%~dp0"
echo Starting QazOpt server...
start "" http://localhost:3000
node server/index.js
pause

