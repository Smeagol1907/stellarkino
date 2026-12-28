@echo off
chcp 65001 >nul
setlocal

REM StellarKino: passkey cuzdani, fabrika ve web sitesi kurulumu (sadece testnet)
REM Ne yapar:
REM   1) Passkey cuzdan kodunu ve cuzdan fabrikasini testnet'e yukler
REM   2) Islem ucretlerini odeyecek yeni bir deneme hesabi (sponsor) olusturur
REM   3) Siteyi Cloudflare Workers'a yayinlar ve gizli degerleri Cloudflare'e koyar
REM Gizli anahtarlar ekrana yazilmaz. Gercek cuzdan ya da ana ag kullanilmaz.
REM Gerekenler: Stellar CLI ve Node.js
REM   winget install --id Stellar.StellarCLI
REM   winget install --id OpenJS.NodeJS.LTS

cd /d "%~dp0\.."

set NET=testnet
set KEY=stellarkino-deployer
set SPONSOR=stellarkino-sponsor
set USDC_LINE=USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5

where stellar >nul 2>nul
if errorlevel 1 (
  echo Stellar CLI bulunamadi. Once: winget install --id Stellar.StellarCLI
  pause
  exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js bulunamadi. Once: winget install --id OpenJS.NodeJS.LTS
  echo Kurduktan sonra bu pencereyi kapatip dosyayi yeniden calistir.
  pause
  exit /b 1
)

echo [1/7] Deneme anahtari hazirlaniyor...
stellar keys address %KEY% >nul 2>nul
if errorlevel 1 (
  stellar keys generate %KEY% --network %NET% --fund
) else (
  stellar keys fund %KEY% --network %NET%
)

echo [2/7] Passkey cuzdan kodu testnet'e yukleniyor...
set WALLET_HASH=
for /f %%A in ('stellar contract upload --wasm dist\stellarkino_passkey_wallet.wasm --source %KEY% --network %NET%') do set WALLET_HASH=%%A
if "%WALLET_HASH%"=="" goto :hata
echo Cuzdan kodu ozeti: %WALLET_HASH%

echo [3/7] Cuzdan fabrikasi kuruluyor...
set FACTORY=
for /f %%A in ('stellar contract deploy --wasm dist\stellarkino_wallet_factory.wasm --source %KEY% --network %NET% --alias stellarkino_factory -- --wallet_wasm %WALLET_HASH%') do set FACTORY=%%A
if "%FACTORY%"=="" goto :hata
echo Fabrika ID: %FACTORY%

echo [4/7] Islem ucretlerini odeyecek sponsor hesabi hazirlaniyor...
stellar keys address %SPONSOR% >nul 2>nul
if errorlevel 1 (
  stellar keys generate %SPONSOR% --network %NET% --fund
) else (
  stellar keys fund %SPONSOR% --network %NET%
)
for /f %%A in ('stellar keys address %SPONSOR%') do set SPONSOR_ADDR=%%A
echo Sponsor adresi: %SPONSOR_ADDR%
stellar tx new change-trust --source %SPONSOR% --line %USDC_LINE% --network %NET% >nul
if errorlevel 1 echo USDC izni zaten var ya da eklenemedi, devam ediliyor.

echo [5/7] Site ayarlari yaziliyor ve paketler kuruluyor...
node app\scripts\fabrika-yaz.mjs %FACTORY%
if errorlevel 1 goto :hata
pushd app
call npm install --no-audit --no-fund
if errorlevel 1 goto :hata_app

echo [6/7] Cloudflare'e giris ve yayin. Tarayicida Cloudflare onay sayfasi acilirsa onayla.
call npx wrangler login
if errorlevel 1 goto :hata_app
call npx wrangler deploy
if errorlevel 1 goto :hata_app

echo [7/7] Gizli degerler Cloudflare'e ekleniyor (ekrana yazilmaz)...
stellar keys secret %SPONSOR% | npx wrangler secret put SPONSOR_SECRET
if errorlevel 1 goto :hata_app
node scripts\rastgele-anahtar.mjs | npx wrangler secret put HMAC_KEY
if errorlevel 1 goto :hata_app
popd

if not exist deploy mkdir deploy
(
  echo wallet_wasm_hash=%WALLET_HASH%
  echo factory_contract_id=%FACTORY%
  echo sponsor_address=%SPONSOR_ADDR%
) >> deploy\testnet.txt

echo.
echo Bitti. Yukaridaki "https://stellarkino....workers.dev" adresi sitenin adresi.
echo Deneme USDC dagitabilmek icin sponsor hesabina Circle'dan testnet USDC al:
echo   https://faucet.circle.com  (Ag: Stellar Testnet, adres: %SPONSOR_ADDR%)
pause
exit /b 0

:hata_app
popd
:hata
echo Bir adim basarisiz oldu. Ekrandaki hatanin fotografini bana gonder.
pause
exit /b 1
