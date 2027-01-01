@echo off
cd /d D:\CLAUDE\ofertas-beta
call npx.cmd --yes tsx --tsconfig tsconfig.json scripts\garimpeira\vigia-grade.ts >> scripts\garimpeira\vigia-grade.log 2>&1
exit /b %ERRORLEVEL%
