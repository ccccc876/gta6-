@echo off
cd /d "%~dp0"
echo ============================================
echo   GTA6 LEONIDA PHOTO MAP - LOCAL SERVER
echo ============================================
echo.

netstat -ano | findstr ":3000" | findstr "LISTENING" >nul 2>&1
if %errorlevel% equ 0 (
  echo [INFO] Port 3000 is in use. Server may already be running.
  echo        Open http://localhost:3000 in your browser.
  echo.
  pause
  exit /b
)

echo Starting server...
start "GTA6-Map-Server" /min cmd /c "node server.js > server.log 2>&1"
timeout /t 3 /nobreak >nul

curl -s -o nul -w "HTTP status: %%{http_code}\n" http://localhost:3000/ 2>nul
if %errorlevel% neq 0 (
  echo [WARN] Server did not respond. Please check server.log
) else (
  echo [OK] Started! Open http://localhost:3000 in your browser.
)
echo.
pause
