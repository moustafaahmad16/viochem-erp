@echo off
rem Runs one of the .sql files in this folder on VIOCHEM's database, after a full backup.
rem   run.cmd add-invoices.sql
rem The VIOCHEM app must be closed. sqlite3.exe must be in this folder (see README.md).
setlocal
chcp 65001 >nul

if "%~1"=="" (
  echo Say which file to run, for example:  run.cmd check.sql
  exit /b 1
)
set "SQL=%~f1"
if not exist "%SQL%" (
  echo There is no file "%~1" here.
  exit /b 1
)
set "SQLITE=%~dp0sqlite3.exe"
if not exist "%SQLITE%" (
  echo sqlite3.exe isn't in this folder. See README.md, step 1.
  exit /b 1
)
if "%VIOCHEM_DB%"=="" (set "DB=%APPDATA%\VIOCHEM\viochem.db") else (set "DB=%VIOCHEM_DB%")
if not exist "%DB%" (
  echo No database at "%DB%".
  exit /b 1
)
tasklist /FI "IMAGENAME eq VIOCHEM.exe" 2>nul | find /I "VIOCHEM.exe" >nul
if not errorlevel 1 (
  echo VIOCHEM is open. Close it on this computer ^(File, Quit^), then run this again.
  exit /b 1
)

rem The health checks only read, so they need no backup.
echo %~n1 | find /I "check" >nul
if not errorlevel 1 goto run

for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "[Environment]::GetFolderPath('MyDocuments')"`) do set "DOCS=%%i"
for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd-HHmmss"`) do set "STAMP=%%i"
set "BACKUPS=%DOCS%\VIOCHEM Backups"
if not exist "%BACKUPS%" mkdir "%BACKUPS%"
set "BACKUP=%BACKUPS%\before-%~n1-%STAMP%.db"
"%SQLITE%" "%DB%" ".backup '%BACKUP:\=/%'"
if errorlevel 1 (
  echo The backup failed, so nothing was run and nothing changed.
  exit /b 1
)
echo Backup saved: %BACKUP%
echo.

:run
"%SQLITE%" -bail "%DB%" ".read '%SQL:\=/%'"
if errorlevel 1 (
  echo.
  echo STOPPED. Nothing in this file was saved: the database is as it was. Fix what is said above and run it again.
  exit /b 1
)
echo.
echo Done. Run "run.cmd check.sql" to check everything, then open VIOCHEM.
