@echo off
setlocal
cd /d "%~dp0"
if not exist "%~dp0LoLCoach.exe" (
  echo LOL Coach launcher: LoLCoach.exe not found. Please extract the whole package first.
  pause
  exit /b 1
)
start "" "%~dp0LoLCoach.exe"
