@echo off
setlocal
cd /d "%~dp0"
set "PLAYWRIGHT_BROWSERS_PATH=%CD%\runtime\browsers"
if not "%~1"=="" goto custom
set "output=reports\demo-%RANDOM%-%RANDOM%"
echo Running the broken and fixed upgrades locally...
"runtime\node.exe" tools\demo.js "%output%"
if errorlevel 1 goto error
start "" "%output%\index.html"
exit /b 0
:custom
set "output=reports\run-%RANDOM%-%RANDOM%"
"runtime\node.exe" src\cli.js run --config "%~f1" --out "%output%"
set "result=%ERRORLEVEL%"
if not exist "%output%\index.html" goto error
start "" "%output%\index.html"
exit /b %result%
:error
echo Check the message above. No browser protections need to be disabled.
pause
exit /b 2
