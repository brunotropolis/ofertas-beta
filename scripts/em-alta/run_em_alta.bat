@echo off
cd /d D:\CLAUDE\ofertas-beta\scripts\em-alta
echo ==== %DATE% %TIME% ==== >> em_alta.log
"C:\Program Files\nodejs\node.exe" coletor_em_alta.mjs >> em_alta.log 2>&1
