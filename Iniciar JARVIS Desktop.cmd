@echo off
setlocal
title JARVIS Desktop
cd /d "%~dp0"

echo ===================================================
echo             J.A.R.V.I.S. DESKTOP
echo ===================================================
echo Iniciando o assistente atraves do Electron...
echo.

call npm run desktop
