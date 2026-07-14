@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title Typing Magic Duel

echo [Typing Magic Duel] Preparing launcher...

where.exe node.exe >nul 2>&1
if errorlevel 1 goto missing_node

where.exe npm.cmd >nul 2>&1
if errorlevel 1 goto missing_npm

if not exist "node_modules\socket.io\package.json" goto install_dependencies
if not exist "node_modules\socket.io-client\package.json" goto install_dependencies
goto run_game

:install_dependencies
echo Installing required packages. Please wait...
call npm.cmd ci --ignore-scripts --no-audit --no-fund
if errorlevel 1 goto install_failed
goto run_game

:run_game
echo The browser will open after the server is ready.
node.exe "scripts\launch-game.js"
if errorlevel 1 goto game_failed
goto finished

:missing_node
echo.
echo Node.js is not installed.
echo Install Node.js 22 or newer from https://nodejs.org/ and try again.
goto failed

:missing_npm
echo.
echo npm.cmd was not found. Reinstall Node.js and try again.
goto failed

:install_failed
echo.
echo Package installation failed. Check your internet connection and try again.
goto failed

:game_failed
echo.
echo The game stopped with an error. Review the message above.

:failed
echo.
pause
endlocal
exit /b 1

:finished
endlocal
exit /b 0
