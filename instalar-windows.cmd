@echo off
rem Doble clic en Windows: lanza instalar-windows.ps1 sin depender de la ExecutionPolicy del equipo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalar-windows.ps1"
if errorlevel 1 pause
