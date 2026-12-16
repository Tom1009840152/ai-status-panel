@echo off
setlocal
if "%~1"=="" (
    node --disable-warning=ExperimentalWarning "%~dp0src\cli.js" --watch
) else (
    node --disable-warning=ExperimentalWarning "%~dp0src\cli.js" %*
)
exit /b %errorlevel%
