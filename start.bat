@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "node_modules" (
  echo 首次运行，正在安装依赖 ...
  call npm install
)
if not exist "client\dist\index.html" (
  echo 正在构建前端资源 ...
  call npm run build
)
echo 正在启动南大作业整合中心 (http://localhost:3456) ...
start "" http://localhost:3456
node server/index.js
pause
