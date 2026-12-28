@echo off
chcp 65001 >nul
setlocal

REM StellarKino bilet kasasi: testnet kurulumu
REM Bu dosya SADECE testnet'te calisir ve yeni, bos bir deneme anahtari kullanir.
REM Hicbir gercek cuzdan, eklenti veya ana ag kullanilmaz.
REM Gereken: Stellar CLI (bir kez):  winget install --id Stellar.StellarCLI

cd /d "%~dp0\.."

set NET=testnet
set KEY=stellarkino-deployer
set FEE_BPS=250

where stellar >nul 2>nul
if errorlevel 1 (
  echo Stellar CLI bulunamadi. Once su komutu calistir:
  echo   winget install --id Stellar.StellarCLI
  pause
  exit /b 1
)

echo [1/5] Deneme anahtari hazirlaniyor ve testnet XLM yukleniyor...
stellar keys address %KEY% >nul 2>nul
if errorlevel 1 (
  stellar keys generate %KEY% --network %NET% --fund
) else (
  stellar keys fund %KEY% --network %NET%
)
for /f %%A in ('stellar keys address %KEY%') do set ADMIN=%%A
echo Admin ve hazine adresi (testnet): %ADMIN%

echo [2/5] Hazir derlenmis kontrat dosyasi kontrol ediliyor...
if not exist dist\stellarkino_ticket_vault.wasm (
  echo dist\stellarkino_ticket_vault.wasm bulunamadi.
  goto :hata
)

echo [3/5] Kontrat testnet'e yukleniyor...
for /f %%A in ('stellar contract deploy --wasm dist\stellarkino_ticket_vault.wasm --source %KEY% --network %NET% --alias stellarkino_vault -- --admin %ADMIN% --treasury %ADMIN% --fee_bps %FEE_BPS%') do set VAULT=%%A
if "%VAULT%"=="" goto :hata
echo Kontrat ID: %VAULT%

echo [4/5] USDC ve EURC izinli listeye ekleniyor...
for /f %%A in ('stellar contract id asset --asset USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5 --network %NET%') do set USDC=%%A
for /f %%A in ('stellar contract id asset --asset EURC:GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO --network %NET%') do set EURC=%%A
stellar contract invoke --id %VAULT% --source %KEY% --network %NET% -- set_token_allowed --token %USDC% --allowed true
if errorlevel 1 goto :hata
stellar contract invoke --id %VAULT% --source %KEY% --network %NET% -- set_token_allowed --token %EURC% --allowed true
if errorlevel 1 goto :hata

REM Platform payi hazineye gider, hazine bu paralari kabul etmeli (guven hatti).
stellar tx new change-trust --source %KEY% --line USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5 --network %NET%
if errorlevel 1 goto :hata
stellar tx new change-trust --source %KEY% --line EURC:GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO --network %NET%
if errorlevel 1 goto :hata

echo [5/5] Sonuc deploy\testnet.txt dosyasina yaziliyor...
if not exist deploy mkdir deploy
(
  echo network=testnet
  echo vault_contract_id=%VAULT%
  echo admin=%ADMIN%
  echo usdc_sac=%USDC%
  echo eurc_sac=%EURC%
  echo fee_bps=%FEE_BPS%
) > deploy\testnet.txt
type deploy\testnet.txt
echo.
echo Bitti. Kontrat ID'sini bana gonderirsen README'ye eklerim.
echo Gezginde gormek icin: https://stellar.expert/explorer/testnet/contract/%VAULT%
pause
exit /b 0

:hata
echo Bir adim basarisiz oldu. Ekrandaki hatanin fotografini bana gonder.
pause
exit /b 1
