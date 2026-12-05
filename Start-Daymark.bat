@echo off
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 goto missingnode
if not exist "web\node_modules\esbuild" (
  echo Installing web dependencies...
  call npm.cmd ci --prefix web
  if errorlevel 1 goto failed
)
if not exist "expo-preview\node_modules\expo" (
  echo Installing Expo dependencies...
  call npm.cmd ci --prefix expo-preview
  if errorlevel 1 goto failed
)
echo Starting Daymark in Expo Go. Scan the QR code with your phone.
echo Keep this window open while using the preview.
call npm.cmd start --prefix expo-preview
goto finished
:missingnode
echo Node.js is required. Install Node.js 24 and try again.
goto failed
:failed
echo Daymark could not start. Check the messages above.
:finished
pause
