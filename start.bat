@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================
echo   GTA6 LEONIDA 机位地图 - 启动脚本
echo ============================================
echo.

netstat -ano | findstr ":3000" | findstr "LISTENING" >nul 2>&1
if %errorlevel% equ 0 (
  echo [提示] 3000 端口已被占用，服务可能已在运行。
  echo 请直接访问 http://localhost:3000
  echo.
  pause
  exit /b
)

echo 正在启动服务...
start "GTA6地图服务" /min cmd /c "node server.js > server.log 2>&1"
timeout /t 3 /nobreak >nul

curl -s -o nul -w "服务状态: HTTP %%{http_code}\n" http://localhost:3000/ 2>nul
if %errorlevel% neq 0 (
  echo [警告] 服务可能未正常启动，请查看 server.log
) else (
  echo 启动成功！请在浏览器访问 http://localhost:3000
)
echo.
pause
