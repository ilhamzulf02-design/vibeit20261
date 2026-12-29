@echo off
title SoftSmith Launcher
echo Menjalankan SoftSmith Backend (http://localhost:3000)...
start "SoftSmith Backend" cmd /k "cd /d "%~dp0backend" && npm run dev"
echo Menjalankan SoftSmith Frontend (http://localhost:5500)...
start "SoftSmith Frontend" cmd /k "cd /d "%~dp0frontend" && node server.js"
timeout /t 2 /nobreak >nul
start http://localhost:5500
echo Selesai. Jangan tutup jendela Backend dan Frontend selama memakai aplikasi.
