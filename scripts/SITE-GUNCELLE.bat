@echo off
chcp 65001 >nul
setlocal
REM StellarKino sitesini gunceller (kontratlara dokunmaz, gizli degerler Cloudflare tarafinda kalir).
REM Wrangler Node.js 22.19 veya ustunu ister. Bilgisayardaki surume dokunmadan,
REM resmi nodejs.org adresinden tek dosyalik yeni bir surum indirip yalnizca burada kullanir.
cd /d "%~dp0\..\app"
set "NVER=v22.24.0"
set "NDIR=%LOCALAPPDATA%\stellarkino-node\%NVER%"
set "NEXE=%NDIR%\node.exe"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js bulunamadi. Once: winget install --id OpenJS.NodeJS.LTS
  pause
  exit /b 1
)
echo [1/3] Yeni Node.js hazirlaniyor...
if exist "%NEXE%" goto nodevar
if not exist "%NDIR%" mkdir "%NDIR%"
curl.exe -fL --retry 3 -o "%NDIR%\indirilen.tmp" "https://nodejs.org/dist/%NVER%/win-x64/node.exe"
if errorlevel 1 goto hata
move /y "%NDIR%\indirilen.tmp" "%NEXE%" >nul
if errorlevel 1 goto hata
:nodevar
"%NEXE%" --version
if errorlevel 1 goto hata
set "PATH=%NDIR%;%PATH%"
echo [2/3] Paketler kuruluyor...
call npm install --no-audit --no-fund
if errorlevel 1 goto hata
echo [3/3] Site Cloudflare uzerine yukleniyor. Tarayicida Cloudflare onayi acilirsa onayla.
"%NEXE%" node_modules\wrangler\bin\wrangler.js deploy
if errorlevel 1 goto hata
echo.
echo Bitti. Site: https://stellarkino.kinoagent.xyz
pause
exit /b 0
:hata
echo Bir adim basarisiz oldu. Ekrandaki hatanin fotografini bana gonder.
pause
exit /b 1
