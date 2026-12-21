@echo off
chcp 65001 >nul
echo Preparar esta PC como kiosco de fotos
echo.
set "URL=http://192.168.0.102:4000/kiosco"
set /p "URL=Direccion del kiosco [%URL%]: "
powershell -NoProfile -Command "Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile -ExecutionPolicy Bypass -NoExit -File \"%~dp0preparar-kiosco.ps1\" -Url \"%URL%\"'"
