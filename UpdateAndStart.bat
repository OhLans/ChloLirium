@echo off
setlocal
pushd "%~dp0" || exit /b 1
git --version >nul 2>&1
if errorlevel 1 (
    echo Git is required for updates. Install Git from https://git-scm.com/downloads
    goto failed
)
if not exist .git (
    echo This folder is not a Git checkout. See Update-Instructions.txt for ZIP installs.
    goto failed
)
git symbolic-ref --quiet HEAD | findstr /x /l /c:"refs/heads/main" >nul
if errorlevel 1 (
    echo Only main receives ChloLirium updates. See Update-Instructions.txt to switch this copy once.
    goto failed
)
rem Parse the handoff before Git can replace this batch file.
(
    git pull --no-rebase --ff-only origin main
    if errorlevel 1 (
        echo Update stopped. Run "git status" to check for local changes.
        popd
        pause
        exit /b 1
    )
    popd
    "%~dp0Start.bat" %*
)
:failed
popd
pause
exit /b 1
