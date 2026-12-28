# StellarKino güvenlik notları

Bu belge StellarKino'nun (testnet) uyguladığı korumaları ve her korumayı sınayan testi listeler. Proje testnet üzerindedir, gerçek para kullanılmaz.

## Kontratlar

| Koruma | Nerede | Test |
| --- | --- | --- |
| Her para hareketi gönderenin imzasını ister (`require_auth`) | ticket_vault | `ticket_vault` testleri, `uctan_uca.rs` |
| Sadece izinli tokenlar (USDC, EURC) | ticket_vault | izinsiz token testleri |
| Taşma kontrollü hesap, durum transferden önce yazılır | ticket_vault | iade ve çekim testleri |
| Bir bilet bir kez iade edilir, çekilmiş oda iptal edilemez | ticket_vault | çift iade ve iptal testleri |
| Passkey imzası secp256r1 ile doğrulanır, yüksek-S imza reddedilir | passkey_wallet | `yuksek_s_imzasi_reddedilir` |
| Challenge tam olarak işlem özeti olmalı, sonrasında ek karakter olamaz | passkey_wallet | başka özet ve ek karakter testleri |
| Tip `webauthn.get` olmalı, kullanıcı onay bayrağı açık olmalı | passkey_wallet | `webauthn.create` ve UP bayrağı testleri |
| Başka passkey ile imza geçmez | passkey_wallet | `uctan_uca.rs` saldırgan testi |
| Süresi geçmiş veya nonce'u değişmiş yetki geçmez | Soroban + cüzdan | `js_uyumu.rs` |
| Cüzdan adresi passkey'den belirlenir, iki kez kurulamaz | wallet_factory | fabrika testleri |

## Sunucu (Cloudflare Worker)

| Koruma | Nasıl | Test |
| --- | --- | --- |
| Gizli anahtarlar yalnızca sunucuda | Sponsor ve HMAC anahtarı `wrangler secret`, `/api/config` hiçbir gizli değer vermez | worker testleri |
| Tutar ve fiyat kontrolü sunucuda | Fiyat en fazla 1000, bahşiş en fazla 100, 7 ondalık, sıkı biçim; gösterim 1 dakika ile 30 gün arası | `parseAmount`, `prepare` testleri |
| İmzalanacak işlemin kontrolü | Simülasyondan çıkan yetkiler yalnızca kullanıcının cüzdanı, beklenen kasa fonksiyonu ve izinli tokenlarda cüzdandan `transfer` olabilir | `checkAuthEntries` testleri |
| İşlem değiştirilemez | Hazırlanan işlem HMAC ile mühürlenir, 180 saniye geçerlidir | mühür testleri |
| WebAuthn origin ve rpId kontrolü | clientDataJSON origin'i ve authenticatorData rpId özeti sunucu adresiyle karşılaştırılır | `checkClientData`, `checkAuthenticatorData` testleri |
| Sponsor ücret sınırı | Bir işlem en fazla 10 XLM ücret, sponsor hesabının kaynak yetkisi kabul edilmez (faucet hariç) | worker testleri |
| Sponsor XLM'ini bitirme | IP başına günde en fazla 20 yeni cüzdan, 20 yeni oda ve 300 işlem, cüzdan başına 10 yeni oda | `cuzdan.test.mjs`, `sayac.test.mjs` |
| Günlük sınırları aynı anda istek atarak aşma | Her sınır tek yerde (Durable Object) sayılır | `cuzdan.test.mjs`, `sayac.test.mjs` |
| Odaya yalnızca bilet sahibi girer | Passkey imzası sunucuda doğrulanır, bilet zincirden okunur; başkasının cüzdanı, sahte jeton ve biletsiz giriş reddedilir | `oda.test.mjs`, tarayıcıda uçtan uca deneme |
| İade edip bedava izleme | Video gösterimden önce gönderilmez, başlangıçta biletler yeniden okunur | tarayıcıda uçtan uca deneme |
| Oda içi yetki ve taşkınlık | Video, sarma ve çıkarma yalnızca oda sahibine açık; sohbet 5 saniyede 5 mesaj, mesaj 300 karakter | tarayıcıda uçtan uca deneme |
| Dış betik | YouTube oynatıcısına yalnızca `/oda` sayfasında izin var, ana sayfada dış betik yok | tarayıcıda uçtan uca deneme |
| CSRF | POST isteklerinde Origin aynı site olmalı ve içerik JSON olmalı, gövde en fazla 16 KB | yabancı origin 403 testi |
| Hız sınırı | IP ve yol başına dakikada 40 istek. Tüm odalar tek sayaçta, IPv6 /64 ağına göre | `sayac.test.mjs` |
| Deneme USDC'si kötüye kullanımı | Cüzdan başına bir kez, IP başına günde en fazla 10 kez | `cuzdan.test.mjs` |
| XSS | Ekrana yazılan her şey `textContent` ile, oda adı kontrol ve yön karakterlerinden temizlenir, 80 karakter sınırı; CSP yalnızca kendi kaynaklar | `cleanTitle` testi |
| Güvenlik başlıkları | CSP, HSTS (https), X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy, COOP | yerel `wrangler dev` başlık kontrolü |
| Kayıt ve izleme | Her istek yapılandırılmış log satırı yazar, Cloudflare observability açık | yapılandırma |
| Kullanıcı başına veri | KV'de passkey kaydı bir kez yazılır, başkasının kaydının üzerine yazılamaz | kayıt testleri |

## Uygulanmayanlar ve nedenleri

- Şifre yok: giriş yalnızca passkey ile, bu yüzden şifre saklama ve şifre sıfırlama bağlantısı da yok.
- Veritabanı sorgusu yok: SQL kullanılmaz, parametreli sorgu gereği doğmaz.
- Hata ayıklama modu yok: Worker üretim derlemesiyle yayınlanır.

## Bilinen sınırlar

- Çok sayıda IP adresi olan biri yine çok oda kurabilir; site yalnızca en yeni 60 odayı listeler.
- Hesap açma, oda kurma ve bilet alma gerçek testnet'te elle denendi (28 Aralık 2026).
- Kontratlar bağımsız bir denetimden geçmedi, testnet içindir.

## Bildirim

Bir açık bulursan depo sahibine özel olarak yaz.
