@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
    where uv >nul 2>nul
    if errorlevel 1 (
        python -m venv .venv
    ) else (
        uv venv --python 3.12 .venv
    )
)
".venv\Scripts\python.exe" -m scripts.start_studio %*
if errorlevel 1 pause
