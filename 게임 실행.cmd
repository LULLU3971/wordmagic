@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title 타자 마법 결투

echo [타자 마법 결투] 실행 준비 중...

where node >nul 2>&1
if errorlevel 1 (
  echo.
  echo Node.js가 설치되어 있지 않습니다.
  echo https://nodejs.org/ 에서 Node.js 22 이상을 설치한 뒤 다시 실행해 주세요.
  pause
  exit /b 1
)

where npm.cmd >nul 2>&1
if errorlevel 1 (
  echo.
  echo npm을 찾지 못했습니다. Node.js를 다시 설치한 뒤 실행해 주세요.
  pause
  exit /b 1
)

if not exist "node_modules\socket.io\package.json" goto install_dependencies
if not exist "node_modules\socket.io-client\package.json" goto install_dependencies
goto run_game

:install_dependencies
echo 처음 실행에 필요한 파일을 설치합니다. 잠시 기다려 주세요.
call npm.cmd ci --ignore-scripts --no-audit --no-fund
if errorlevel 1 (
  echo.
  echo 필요한 파일을 설치하지 못했습니다. 인터넷 연결을 확인한 뒤 다시 실행해 주세요.
  pause
  exit /b 1
)

:run_game
echo 서버가 준비되면 브라우저가 자동으로 열립니다.
node scripts\launch-game.js
if errorlevel 1 (
  echo.
  echo 게임 실행 중 오류가 발생했습니다. 위 메시지를 확인해 주세요.
  pause
  exit /b 1
)

endlocal
