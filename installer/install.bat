@echo off
rem glyphOS installer for Windows: double-click, or run  install.bat --list
setlocal
where py >nul 2>nul && (set PY=py -3) || (set PY=python)
%PY% --version >nul 2>nul || (
  echo Python 3 is needed: https://www.python.org/downloads/  ^(tick "Add python.exe to PATH"^)
  pause
  exit /b 1
)
%PY% "%~dp0install.py" %*
if "%1"=="" pause
