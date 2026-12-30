@echo off
setlocal
set "APP=%~dp0desktop\LoLCoach.exe"
if exist "%APP%" (
  start "" "%APP%"
  exit /b 0
)
wscript.exe "%~dp0bin\launch-live-coach.vbs"
