@echo off
setlocal
set OPENBLAS_NUM_THREADS=1
cd /d "%~dp0"
python -B -c "import lz4.block, numpy, PIL" 2>nul || python -m pip install numpy lz4 pillow
python -B -X utf8 server.py
if errorlevel 1 pause
