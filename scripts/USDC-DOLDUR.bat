@echo off
chcp 65001 >nul
setlocal
REM Sitenin deneme USDC kasasini doldurur (yalnizca testnet, gercek para yok).
REM Sponsor hesabindaki test XLM'inin bir kismini testnet borsasinda USDC'ye cevirir.
cd /d "%~dp0\..\app"
set "NEXE=%LOCALAPPDATA%\stellarkino-node\v22.24.0\node.exe"
if not exist "%NEXE%" (
  echo Once SITE-GUNCELLE.bat dosyasini bir kez calistir.
  pause
  exit /b 1
)
where stellar >nul 2>nul
if errorlevel 1 (
  echo Stellar CLI bulunamadi. Once: winget install --id Stellar.StellarCLI
  pause
  exit /b 1
)
echo Test XLM, USDC'ye cevriliyor...
stellar keys secret stellarkino-sponsor | "%NEXE%" scripts\usdc-doldur.mjs calistir
if errorlevel 1 (
  echo Bir adim basarisiz oldu. Ekrandaki hatanin fotografini bana gonder.
  pause
  exit /b 1
)
echo.
echo Bitti. Sitede "20 deneme USDC'si al" dugmesi artik calisir.
pause
