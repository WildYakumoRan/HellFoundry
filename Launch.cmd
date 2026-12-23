@echo off
setlocal
cd /d "%~dp0"
if /i not "%~1"=="--console" (
    start "Foundry v005 - Editor" "%ComSpec%" /d /c call Launch.cmd --console
    exit /b
)
title Foundry v005 - Close this window to stop the editor
echo Foundry v005
echo Keep this window open while editing. Close it to stop the server.
set OPENBLAS_NUM_THREADS=1
if exist "Foundry.exe" (
    Foundry.exe
) else (
    python -B -c "import lz4.block, numpy, PIL, manifold3d" 2>nul || python -m pip install numpy lz4 pillow manifold3d
    python -B -X utf8 server.py
)
if errorlevel 1 pause

