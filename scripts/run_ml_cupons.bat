@echo off
cd /d D:\CLAUDE\ofertas-beta
"C:\Program Files\nodejs\node.exe" scripts\ml_cupons.js >> scripts\ml_cupons.log 2>&1
exit /b %ERRORLEVEL%
