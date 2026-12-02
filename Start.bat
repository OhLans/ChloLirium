@echo off
setlocal
pushd "%~dp0" || exit /b 1
set "NODE_ENV=production"
call npm install --no-save --no-audit --no-fund --loglevel=error --no-progress --omit=dev --ignore-scripts
if errorlevel 1 (
    echo Dependency installation failed. The server has not been started.
    popd
    pause
    exit /b 1
)
node server.js %*
set "CHLO_EXIT_CODE=%errorlevel%"
popd
pause
exit /b %CHLO_EXIT_CODE%
