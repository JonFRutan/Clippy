@echo off
REM Run this on a Windows machine to build Clippy-Setup.exe.
REM Requires: pip install pyinstaller
REM Output:   dist\Clippy-Setup.exe

pip install pyinstaller || exit /b 1

pyinstaller --onefile --console --name Clippy-Setup ^
  --add-data "server;server" ^
  --add-data "extension;extension" ^
  install.py || exit /b 1

echo.
echo Build complete: dist\Clippy-Setup.exe
echo Send that file to your friend — it includes Python and everything needed.
pause
