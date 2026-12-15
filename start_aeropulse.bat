@echo off
setlocal enabledelayedexpansion

cd /d "%~dp0"

echo ============================================================
echo   Aeropulse - Drone Telemetry Ingestion ^& Storage Engine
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
    where winget >nul 2>&1
    if not errorlevel 1 (
        set /p INSTALL_CHOICE="Would you like to install Docker Desktop now via winget? [Y/N]: "
        if /i "!INSTALL_CHOICE!"=="Y" (
            echo Installing Docker Desktop...
            winget install -e --id Docker.DockerDesktop --accept-package-agreements --accept-source-agreements
            if errorlevel 1 (
                echo [ERROR] Docker Desktop installation failed. Please install manually from https://www.docker.com/products/docker-desktop/
                pause
                exit /b 1
            )
            echo.
            echo [OK] Docker Desktop installed! Please restart your terminal or reboot if prompted, then run start_aeropulse.bat again.
            pause
            exit /b 0
        )
    )
    echo [ERROR] Docker Desktop is required. Download it from: https://www.docker.com/products/docker-desktop/
    pause
    exit /b 1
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
echo [1/3] Building and starting Aeropulse stack (NATS, TimescaleDB, Server, 100-Drone Simulator, Prometheus)...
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
if !attempts! GEQ 30 (
    echo [WARN] Timed out waiting for /health. Opening endpoints anyway; check logs with: docker compose logs -f
    goto open_urls
)
timeout /t 2 /nobreak >nul
goto wait_health

:healthy
echo [OK] Aeropulse telemetry-server is healthy!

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
docker compose logs -f telemetry-server drone-simulator
