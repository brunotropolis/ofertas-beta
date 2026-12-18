@echo off
rem Garimpeira abastece o estoque com Shopee (18/12). Nao posta: o publicador automatico escolhe.
cd /d D:\CLAUDE\ofertas-beta
echo ==== %date% %time% >> scripts\garimpeira\.saida\abastecer-shopee.log
node scripts\garimpeira\selecao.mjs --abastecer-shopee --max 8 >> scripts\garimpeira\.saida\abastecer-shopee.log 2>&1
