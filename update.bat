@echo off
REM Cashsense updater (Windows).
REM
REM What it does, in order:
REM   1. Verifies Docker Desktop is installed + running.
REM   2. Checks for uncommitted / untracked local changes; if any, asks
REM      to confirm they'll be discarded.
REM   3. Pulls the latest code with `git fetch` + `git reset --hard
REM      origin/master`.
REM   4. Stops the running container gracefully (data persists in the
REM      named Docker volume `cashsense_data`).
REM   5. Rebuilds + restarts the image and pings the health endpoint.
REM
REM Safe to run repeatedly. Your data (transactions, settings,
REM attachments, API keys) is NEVER touched.

setlocal enabledelayedexpansion

REM Run from the script's own directory.
cd /d "%~dp0"

echo.
echo Cashsense -- update to the latest version
echo.

REM ---- Sanity checks ------------------------------------------------

where git >nul 2>&1
if errorlevel 1 (
    echo Git isn't installed.
    echo Install it from https://git-scm.com/downloads and try again.
    goto :pause_exit_1
)

git rev-parse --show-toplevel >nul 2>&1
if errorlevel 1 (
    echo This folder isn't a Cashsense checkout.
    echo Make sure you're running update.bat from the cashsense folder.
    goto :pause_exit_1
)

where docker >nul 2>&1
if errorlevel 1 (
    echo Docker Desktop isn't installed.
    echo Download it from https://www.docker.com/products/docker-desktop
    echo and run this update script again after installing.
    goto :pause_exit_1
)

docker info >nul 2>&1
if errorlevel 1 (
    echo Docker Desktop isn't running.
    echo Start Docker Desktop, wait for the whale icon to stop animating,
    echo then run this script again.
    goto :pause_exit_1
)

REM ---- Local-change guard ------------------------------------------

set "DIRTY=0"

git diff --quiet
if errorlevel 1 set "DIRTY=1"

git diff --cached --quiet
if errorlevel 1 set "DIRTY=1"

REM Check for untracked files
for /f "delims=" %%U in ('git ls-files --others --exclude-standard') do (
    set "DIRTY=1"
    goto :after_untracked_check
)
:after_untracked_check

if "!DIRTY!" == "1" (
    echo You have local changes that don't match the official version.
    echo These files will be reset to the latest version ^(changes lost^):
    echo.
    git status --short
    echo.
    set /p "CONFIRM=Reset everything and continue with the update? [y/N] "
    if /i not "!CONFIRM!" == "y" if /i not "!CONFIRM!" == "yes" (
        echo.
        echo Aborted. Your changes have not been touched.
        goto :pause_exit_0
    )
)

REM ---- Pull latest -------------------------------------------------

echo.
echo --^> Fetching the latest version from GitHub...
git fetch origin master
if errorlevel 1 goto :git_failed

echo --^> Switching to the latest version...
git checkout master 2>nul
if errorlevel 1 (
    git checkout -B master origin/master
    if errorlevel 1 goto :git_failed
)
git reset --hard origin/master
if errorlevel 1 goto :git_failed
git clean -fd

REM ---- Rebuild + restart -------------------------------------------

echo.
echo --^> Stopping the running app ^(your data stays safe^)...
docker compose down

echo.
echo --^> Rebuilding and starting Cashsense.
echo     This can take 5-10 minutes the first time. Subsequent updates are much faster.
echo.
docker compose up -d --build
if errorlevel 1 goto :docker_failed

REM ---- Health check ------------------------------------------------

echo.
echo --^> Waiting for Cashsense to come online...
set "ATTEMPT=0"
:health_loop
set /a ATTEMPT+=1
curl -sf http://localhost:1420/api/health >nul 2>&1
if not errorlevel 1 goto :health_ok
if !ATTEMPT! geq 30 goto :health_slow
timeout /t 2 /nobreak >nul
goto :health_loop

:health_ok
echo.
echo OK. Cashsense is up.
echo.
echo Open http://localhost:1420 in your browser.
goto :pause_exit_0

:health_slow
echo.
echo The app started but isn't responding on http://localhost:1420 yet.
echo Wait a few more seconds and refresh the browser.
echo If it still doesn't come up, run:  docker compose logs cashsense
goto :pause_exit_0

:git_failed
echo.
echo Couldn't pull the latest code. Check your internet connection,
echo or that the GitHub repository is reachable.
goto :pause_exit_1

:docker_failed
echo.
echo Couldn't rebuild the Docker image. Make sure Docker Desktop is healthy.
goto :pause_exit_1

:pause_exit_0
echo.
pause
exit /b 0

:pause_exit_1
echo.
pause
exit /b 1
