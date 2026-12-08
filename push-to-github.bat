@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================
echo   Push GTA6 Photo Map to GitHub
echo   Repo: https://github.com/ccccc876/GTAG6
echo ============================================
echo.

REM --- Check we are inside a git repo ---
git rev-parse --is-inside-work-tree >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Current folder is not a git repository:
    echo         %~dp0
    echo.
    pause
    exit /b 1
)

REM --- Make sure origin points to the right repo ---
echo [1/4] Checking remote "origin" ...
git remote set-url origin https://github.com/ccccc876/GTAG6.git >nul 2>&1
if errorlevel 1 (
    git remote add origin https://github.com/ccccc876/GTAG6.git
)
echo        Remote: https://github.com/ccccc876/GTAG6.git

REM --- Stage changes (node_modules is excluded by .gitignore) ---
echo [2/4] Staging changes ...
git add -A
if errorlevel 1 (
    echo [ERROR] git add failed.
    pause
    exit /b 1
)

REM --- Commit only when there is something to commit ---
echo [3/4] Checking for changes to commit ...
git diff --cached --quiet
if errorlevel 1 (
    git commit -m "Update GTA6 photo map"
    if errorlevel 1 (
        echo [ERROR] git commit failed.
        pause
        exit /b 1
    )
) else (
    echo        Nothing new to commit, skipping.
)

REM --- Push. First run may pop up a browser for GitHub login ---
echo [4/4] Pushing to GitHub ...
echo        If this is your first time, a browser window will open
echo        for GitHub login. Please sign in to continue.
echo.
git push -u origin main
if errorlevel 1 (
    echo.
    echo [ERROR] Push failed. Possible reasons:
    echo   1. GitHub login was not completed
    echo   2. Network / proxy problem
    echo   3. Repo does not exist or account has no write access
    echo   4. Remote has commits this local repo does not have
    echo      ^(run: git pull --rebase origin main^)
    echo.
    pause
    exit /b 1
)

echo.
echo ============================================
echo   SUCCESS! Code is now on GitHub:
echo   https://github.com/ccccc876/GTAG6
echo ============================================
echo.
pause
