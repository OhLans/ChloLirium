@echo off
setlocal
pushd "%~dp0" || exit /b 1
if not exist "node_modules\open\package.json" (
    echo Run Start.bat once to install the application.
    popd
    pause
    exit /b 1
)
node tools/open-extensions.js %*
set "result=%errorlevel%"
popd
if not "%result%"=="0" pause
exit /b %result%
