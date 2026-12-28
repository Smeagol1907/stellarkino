@echo off
chcp 65001 >nul
setlocal
REM Hazine hesabinin USDC ve EURC kabul etmesini saglar (guven hatti, yalnizca testnet).
REM Bu izin olmadan platform payi odenemez ve "Kazanci cek" calismaz. Bir kez yeterli.
set NET=testnet
set KEY=stellarkino-deployer
where stellar >nul 2>nul
if errorlevel 1 (
  echo Stellar CLI bulunamadi. Once: winget install --id Stellar.StellarCLI
  pause
  exit /b 1
)
echo Hazine hesabi:
stellar keys address %KEY%
if errorlevel 1 goto :hata
echo USDC ve EURC izinleri ekleniyor...
stellar tx new change-trust --source %KEY% --line USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5 --network %NET%
if errorlevel 1 goto :hata
stellar tx new change-trust --source %KEY% --line EURC:GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO --network %NET%
if errorlevel 1 goto :hata
echo.
echo Bitti. Sitede "Kazanci cek" artik calisir.
pause
exit /b 0
:hata
echo Bir adim basarisiz oldu. Ekrandaki hatanin fotografini bana gonder.
pause
exit /b 1
