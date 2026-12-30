@echo off
title 停止 LoL ADC Training 本地服务
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0bin\stop-servers.ps1"
pause
