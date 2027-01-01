@echo off
setlocal EnableDelayedExpansion
title AI-Powered Data Analyst - Launcher

set "ROOT=%~dp0"
set "BACKEND_DIR=%ROOT%backend"
set "FRONTEND_DIR=%ROOT%frontend"
set "PYTHON_EXE=%BACKEND_DIR%\.venv\Scripts\python.exe"
set "ENV_FILE=%ROOT%.env"

echo.
echo ==========================================================
echo   AI-Powered Data Analyst - Starting Workspace
echo ==========================================================
echo.

:: 1. Check backend Python virtual environment
if not exist "%PYTHON_EXE%" (
    echo [MISSING] Backend Python environment was not found at:
    echo   %PYTHON_EXE%
    echo.
    echo Please create it first:
    echo   cd backend
    echo   python -m venv .venv
    echo   .venv\Scripts\python.exe -m pip install -r requirements.txt
    echo.
    if not "%DA_NO_PAUSE%"=="1" pause
    exit /b 1
)

:: 2. Check Node.js and npm
where node >nul 2>&1
if errorlevel 1 (
    echo [MISSING] Node.js is not installed or not in PATH.
    echo Please install Node.js 20 or newer from https://nodejs.org/ and try again.
    echo.
    if not "%DA_NO_PAUSE%"=="1" pause
    exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
    echo [MISSING] npm is not available in PATH.
    echo Please reinstall Node.js 20 or newer from https://nodejs.org/ and try again.
    echo.
    if not "%DA_NO_PAUSE%"=="1" pause
    exit /b 1
)

:: 3. Check frontend dependencies
if not exist "%FRONTEND_DIR%\node_modules" (
    echo [MISSING] Frontend packages are not installed in:
    echo   %FRONTEND_DIR%\node_modules
    echo.
    echo Please install them first:
    echo   cd frontend
    echo   npm install
    echo.
    if not "%DA_NO_PAUSE%"=="1" pause
    exit /b 1
)

:: 4. Check .env (warn only - non-AI features still work offline!)
if not exist "%ENV_FILE%" (
    echo [WARNING] No .env file found in the project folder.
    echo   AI features ^(Understand, Chat, Investigate, Dashboards, Reports^) need GEMINI_API_KEY in .env.
    echo   Copy .env.example to .env and add your key. Non-AI features and saved items still work.
    echo.
) else (
    findstr /B /C:"GEMINI_API_KEY=" "%ENV_FILE%" >nul 2>&1
    if errorlevel 1 (
        echo [WARNING] GEMINI_API_KEY was not found in .env.
        echo   Non-AI features and saved items still work, but AI features need a key.
        echo.
    ) else (
        for /f "tokens=1,* delims==" %%A in ('findstr /B /C:"GEMINI_API_KEY=" "%ENV_FILE%"') do (
            if "%%B"=="" (
                echo [WARNING] GEMINI_API_KEY in .env is blank.
                echo   Non-AI features and saved items still work, but AI features need a key.
                echo.
            )
        )
    )
)

:: 5. Start backend if port 8000 is not already serving
powershell -NoProfile -Command "try { $r = Invoke-RestMethod -Uri 'http://127.0.0.1:8000/api/health' -TimeoutSec 2; if ($r.status -eq 'ok') { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if errorlevel 1 (
    echo [1/2] Starting backend server on http://127.0.0.1:8000 ...
    start "AI Data Analyst - Backend" /D "%BACKEND_DIR%" cmd /k ""%PYTHON_EXE%" -m uvicorn app.main:app --host 127.0.0.1 --port 8000"
) else (
    echo [1/2] Backend server is already running on http://127.0.0.1:8000
)

:: 6. Start frontend if port 5173 is not already serving
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:5173' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if errorlevel 1 (
    echo [2/2] Starting frontend server on http://127.0.0.1:5173 ...
    start "AI Data Analyst - Frontend" /D "%FRONTEND_DIR%" cmd /k "npm run dev -- --host 127.0.0.1 --port 5173"
) else (
    echo [2/2] Frontend server is already running on http://127.0.0.1:5173
)

:: 7. Wait for both servers to become ready (up to 30 seconds)
echo.
echo Waiting for the app to get ready...
powershell -NoProfile -Command "$ok = $false; for ($i=0; $i -lt 60; $i++) { try { $b = Invoke-RestMethod -Uri 'http://127.0.0.1:8000/api/health' -TimeoutSec 1; $f = Invoke-WebRequest -Uri 'http://127.0.0.1:5173' -UseBasicParsing -TimeoutSec 1; if ($b.status -eq 'ok' -and $f.StatusCode -eq 200) { $ok = $true; break } } catch {}; Start-Sleep -Milliseconds 500 }; if ($ok) { exit 0 } else { exit 1 }"
if errorlevel 1 (
    echo.
    echo [ERROR] One or both servers did not respond within 30 seconds.
    echo Please check the "AI Data Analyst - Backend" and "AI Data Analyst - Frontend" windows for details.
    echo.
    if not "%DA_NO_PAUSE%"=="1" pause
    exit /b 1
)

echo.
echo [READY] App is running at: http://127.0.0.1:5173
if not "%DA_NO_BROWSER%"=="1" (
    start "" "http://127.0.0.1:5173"
)
echo Keep the Backend and Frontend windows open while using the app.
echo.
if not "%DA_NO_PAUSE%"=="1" pause
exit /b 0
