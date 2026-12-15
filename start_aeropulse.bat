@echo off
setlocal enabledelayedexpansion

cd /d "%~dp0"

echo ============================================================
echo   AeroPulse - Autonomous Drone Fleet Intelligence Platform
echo ============================================================
echo.

REM Check PATH and common Docker Desktop installation directories
where docker >nul 2>&1
if errorlevel 1 (
    if exist "C:\Program Files\Docker\Docker\resources\bin\docker.exe" (
        set "PATH=%PATH%;C:\Program Files\Docker\Docker\resources\bin"
    ) else if exist "%LOCALAPPDATA%\Programs\Docker\Docker\resources\bin\docker.exe" (
        set "PATH=%PATH%;%LOCALAPPDATA%\Programs\Docker\Docker\resources\bin"
    )
)

where docker >nul 2>&1
if errorlevel 1 (
    echo [WARN] Docker is not installed on this machine.
    echo.
    echo Choose how to proceed:
    echo   [1] Launch AeroPulse Web UI in Dev Simulator Mode ^(Node.js, no Docker required^)
    echo   [2] Install Docker Desktop via winget
    echo   [3] Exit
    echo.
    set /p NO_DOCKER_CHOICE="Enter choice [1/2/3]: "

    if "!NO_DOCKER_CHOICE!"=="1" goto start_frontend_dev
    if "!NO_DOCKER_CHOICE!"=="2" (
        where winget >nul 2>&1
        if errorlevel 1 (
            echo [ERROR] winget is not available. Download Docker Desktop from: https://www.docker.com/products/docker-desktop/
            pause
            exit /b 1
        )
        echo Installing Docker Desktop...
        winget install -e --id Docker.DockerDesktop --accept-package-agreements --accept-source-agreements
        if errorlevel 1 (
            echo [ERROR] Docker Desktop installation failed.
            pause
            exit /b 1
        )
        echo [OK] Docker Desktop installed! Restart your terminal or reboot if prompted, then re-run start_aeropulse.bat.
        pause
        exit /b 0
    )
    exit /b 0
)

docker info >nul 2>&1
if errorlevel 1 (
    echo [INFO] Docker daemon is not running. Attempting to launch Docker Desktop...
    if exist "C:\Program Files\Docker\Docker\Docker Desktop.exe" (
        start "" "C:\Program Files\Docker\Docker\Docker Desktop.exe"
    ) else if exist "%LOCALAPPDATA%\Programs\Docker\Docker\Docker Desktop.exe" (
        start "" "%LOCALAPPDATA%\Programs\Docker\Docker\Docker Desktop.exe"
    ) else (
        echo [ERROR] Could not find Docker Desktop.exe. Please start Docker Desktop manually.
        pause
        exit /b 1
    )

    echo Waiting for Docker daemon to become ready...
    set /a docker_attempts=0
    :wait_docker
    set /a docker_attempts+=1
    docker info >nul 2>&1
    if not errorlevel 1 goto docker_ready
    if !docker_attempts! GEQ 45 (
        echo [ERROR] Timed out waiting for Docker daemon. Please ensure Docker Desktop started cleanly.
        pause
        exit /b 1
    )
    timeout /t 2 /nobreak >nul
    goto wait_docker
)

:docker_ready
echo [1/3] Building and starting full AeroPulse stack...
echo       Services: NATS JetStream, TimescaleDB, Go Ingestion, Rust Analytics, 100-Drone Simulator, Frontend, Prometheus
docker compose up -d --build
if errorlevel 1 (
    echo [ERROR] Failed to start Docker Compose stack.
    pause
    exit /b 1
)

echo.
echo [2/3] Waiting for telemetry-server health check at http://localhost:8080/health ...
set /a attempts=0
:wait_health
set /a attempts+=1
curl -sf http://localhost:8080/health >nul 2>&1
if not errorlevel 1 goto healthy
if !attempts! GEQ 35 (
    echo [WARN] Timed out waiting for /health. Opening endpoints anyway; check logs with: docker compose logs -f
    goto open_urls
)
timeout /t 2 /nobreak >nul
goto wait_health

:healthy
echo [OK] AeroPulse backend is healthy!

:open_urls
echo.
echo [3/3] Opening AeroPulse Web Platform in your default browser...
start "" "http://localhost:3000"
start "" "http://localhost:9090"

echo.
echo Stack is running! Useful endpoints:
echo   AeroPulse UI  : http://localhost:3000
echo   Go API Server : http://localhost:8080/api/v1/drones/active
echo   Rust Analytics: http://localhost:8081/api/v1/analytics/summary
echo   Health Check  : http://localhost:8080/health
echo   Metrics       : http://localhost:8080/metrics
echo   Prometheus UI : http://localhost:9090
echo.
echo Press any key to stream live logs (Ctrl+C to stop viewing logs; containers stay running)...
pause >nul
docker compose logs -f telemetry-server rust-analytics drone-simulator frontend
exit /b 0

:start_frontend_dev
echo.
echo [INFO] Starting AeroPulse Frontend in Dev Simulator Mode...
where npm >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js / npm is not installed or not in PATH.
    pause
    exit /b 1
)
cd /d "%~dp0frontend"
if not exist "node_modules" (
    echo Installing frontend dependencies...
    call npm install
    if errorlevel 1 (
        echo [ERROR] npm install failed.
        pause
        exit /b 1
    )
)
echo Opening http://localhost:5173 in your default browser...
start "" "http://localhost:5173"
call npm run dev
