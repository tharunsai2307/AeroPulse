@echo off
setlocal enabledelayedexpansion

cd /d "%~dp0"

echo ============================================================
echo   Aeropulse - Drone Telemetry Ingestion ^& Storage Engine
echo ============================================================
echo.

where docker >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Docker is not installed or not in PATH.
    echo Please install Docker Desktop and try again.
    pause
    exit /b 1
)

docker info >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Docker daemon is not running.
    echo Please start Docker Desktop and wait for it to be ready.
    pause
    exit /b 1
)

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
echo [3/3] Opening Aeropulse endpoints in your default browser...
start "" "http://localhost:8080/api/v1/drones/active"
start "" "http://localhost:9090"

echo.
echo Stack is running! Useful endpoints:
echo   Active Drones : http://localhost:8080/api/v1/drones/active
echo   Low-Bat Alerts: http://localhost:8080/api/v1/alerts
echo   Health Check  : http://localhost:8080/health
echo   Metrics       : http://localhost:8080/metrics
echo   Prometheus UI : http://localhost:9090
echo.
echo Press any key to stream live logs (Ctrl+C to stop viewing logs; containers stay running)...
pause >nul
docker compose logs -f telemetry-server drone-simulator
