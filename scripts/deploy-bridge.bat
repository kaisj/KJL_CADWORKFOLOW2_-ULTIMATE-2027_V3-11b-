@echo off
setlocal
chcp 65001 >nul
echo ====================================================================
echo  KJL AutoCAD Automation Studio - Build, Verify ^& Deploy Bridge
echo  Cibles : AutoCAD 2015 (.NET 4.5) a AutoCAD 2027 (.NET 10.0)
echo  Plugin dedie : KJLAutomationStudioBridge (id: kjl-automation-studio-bridge, port 5280)
echo  Destination  : %APPDATA%\Autodesk\ApplicationPlugins\KJLAutomationStudioBridge.bundle
echo ====================================================================
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Build-Verify-Deploy-Bridge.ps1" %*
set EXITCODE=%ERRORLEVEL%
echo.
if %EXITCODE% EQU 0 (
  echo [OK] Operation terminee avec succes.
) else (
  echo [ERREUR] Operation bloquee ou echouee (code %EXITCODE%). ApplicationPlugins n'a pas ete corrompu.
)
pause
exit /b %EXITCODE%
