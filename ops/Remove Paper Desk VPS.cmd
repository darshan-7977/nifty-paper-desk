@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0PaperDesk-VPS.ps1" -Action Remove
pause
