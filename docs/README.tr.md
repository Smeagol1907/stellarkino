# StellarKino: bilet kasası (Soroban)

StellarKino, birlikte film izleme odası (watch party) uygulamasının Stellar sürümüdür.
Bu klasör, odaya giriş biletlerini ve bahşişleri yöneten Soroban kontratını içerir.

## Testnet kontratı

| Alan | Değer |
| --- | --- |
| Ağ | Stellar testnet |
| Kontrat ID | `CB6K3KUQUFDT45Q3Z2C23KI5XWYEDKJQKUD7Q7OBIFUUO7Y2NL2YW5PB` |
| Gezgin | https://stellar.expert/explorer/testnet/contract/CB6K3KUQUFDT45Q3Z2C23KI5XWYEDKJQKUD7Q7OBIFUUO7Y2NL2YW5PB |
| Admin ve hazine (testnet deneme anahtarı) | `GDVXWTALFYUAAEEDZM3CCUBHJC7ARGQXAMY5LH3QEWZTRKBTVAKXJSM5` |
| İzinli USDC (SAC) | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| İzinli EURC (SAC) | `CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ` |
| Platform payı | 250 bps (%2.5) |
| Yükleme tarihi | 15 Aralık 2026 |

## Nasıl çalışır

1. **Oda kurulur:** host, bilet fiyatını, tokenı (USDC veya EURC), başlama saatini ve isterse koltuk sınırını belirler.
2. **Bilet alınır:** izleyici öder, para gösterim başlayana kadar kontratta emanette durur.
3. **İade:** gösterim başlamadan önce izleyici parasının tamamını geri alır. Oda iptal edilirse gösterim saatinden sonra da iade alır.
4. **Çekim:** gösterim başladıktan sonra host kazancını çeker. Küçük bir platform payı (varsayılan %2.5, en fazla %10) hazineye gider.
5. **Bahşiş:** izleyiciler istediği an host'a doğrudan USDC veya EURC bahşiş gönderebilir.
6. **Başka ağdan bilet (yol haritası):** kontrattaki `buy_ticket_for`, CCTP ile gelen USDC'yi izleyici adına bilete çevirecek bir aracı için hazırdır. Sitede henüz yoktur.

Sunucu bir izleyiciyi odaya alırken biletini doğrudan zincirdeki kayıttan okur (aşağıda "İzleme odası").

## Fonksiyonlar

| Fonksiyon | Kim çağırır | Ne yapar |
| --- | --- | --- |
| `create_room(host, token, price, starts_at, max_seats)` | Host | Oda kurar, oda numarasını döndürür |
| `buy_ticket(viewer, room_id)` | İzleyici | Kendi biletini alır |
| `buy_ticket_for(payer, viewer, room_id)` | Ödeyen | Başkası adına bilet alır (hediye veya CCTP aracısı) |
| `refund(viewer, room_id)` | Bilet sahibi | Gösterimden önce veya iptalde tam iade |
| `cancel_room(room_id)` | Host | Odayı iptal eder, iadeleri açar |
| `withdraw(room_id)` | Host | Gösterim başladıktan sonra kazancı çeker |
| `tip(from, room_id, token, amount)` | Herkes | Host'a doğrudan bahşiş |
| `set_token_allowed(token, allowed)` | Admin | USDC, EURC gibi tokenlara izin verir |
| `set_fee(treasury, fee_bps)` | Admin | Platform payını değiştirir (mevcut odaları etkilemez) |
| `set_admin(new_admin)` | Admin ve yeni admin | Yetkiyi devreder |
| `get_room`, `has_ticket`, `is_token_allowed`, `fee_bps`, `admin`, `treasury` | Herkes | Okuma |

## Güvenlik

- Her para hareketi, parayı gönderen adresin imzasını (`require_auth`) ister.
- Sadece admin'in izin verdiği token kontratları kabul edilir, sahte token ile oda kurulamaz.
- Bir izleyici bir odada tek bilet tutar, aynı bilet iki kez iade edilemez.
- İade, bilete ödenen tutar üzerinden yapılır. Oda kurulduğu andaki platform payı o oda için sabittir.
- Tüm hesaplar taşma kontrollü yapılır, durum token transferinden önce yazılır.
- Kazanç çekildikten sonra oda iptal edilemez, iptal edilen odadan kazanç çekilemez.

## Test

```
cargo test
stellar contract build   # dist klasörüne kopyalamak için: target/wasm32v1-none/release/stellarkino_ticket_vault.wasm
```

28 test: ödeme, emanet, platform payı, iade, iptal, koltuk sınırı, çift bilet, izinsiz token, imza (yetki) kontrolleri ve bahşiş.

## Testnet'e yükleme

Sadece testnet ve yeni, boş bir deneme anahtarı kullanılır. Gerçek bir cüzdan gerekmez.

1. Stellar CLI'yi bir kez kur: `winget install --id Stellar.StellarCLI`
2. Windows'ta `scripts\KONTRAT-KUR.bat` dosyasına çift tıkla (macOS/Linux: `scripts/kontrat-kur.sh`).
3. Betik deneme anahtarını oluşturur, testnet XLM yükler, hazır derlenmiş `dist/stellarkino_ticket_vault.wasm` dosyasını yükler (Rust kurmaya gerek yok), USDC ve EURC'ye izin verir ve sonucu `deploy/testnet.txt` dosyasına yazar.

Kullanılan testnet tokenları (Circle):

- USDC: `USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`
- EURC: `EURC:GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO`

Deneme için testnet USDC ve EURC: https://faucet.circle.com


## Passkey ile giriş ve bilet sitesi

Kullanıcı cüzdan eklentisi kurmaz. Telefonun ya da bilgisayarın passkey'i (Face ID, parmak izi, Windows Hello) bir Soroban akıllı cüzdanının anahtarı olur.

| Parça | Yer | Ne yapar |
| --- | --- | --- |
| `passkey_wallet` | `contracts/passkey_wallet` | Akıllı cüzdan. `__check_auth` WebAuthn imzasını secp256r1 ile doğrular, challenge'ın tam olarak işlem özeti olduğunu, `webauthn.get` tipini ve kullanıcı onayı bayrağını kontrol eder. |
| `wallet_factory` | `contracts/wallet_factory` | Her passkey için aynı adresi veren cüzdan fabrikası (`address_of`, `deploy`). |
| Site ve sunucu | `app/` | Cloudflare Worker. İşlemi hazırlar, passkey imzasını ekler, ücreti sponsor hesap öder. |

Akış: kullanıcı "Passkey ile hesap aç" der, sunucu fabrikadan cüzdanı kurar. Her işlemde (oda kur, bilet al, iade, bahşiş, kazanç çek) sunucu işlemi simüle eder, yalnızca beklenen yetkileri içerdiğini kontrol eder ve tarayıcıya imzalanacak özeti verir. Tarayıcı passkey onayı alır, sunucu imzayı ekleyip işlemi gönderir. Kullanıcının XLM'e ihtiyacı yoktur.

### Kurulum (Windows)

`scripts\SITE-KUR.bat` dosyasını çalıştır. Sırasıyla:

1. Cüzdan kodunu yükler, fabrikayı testnet'e kurar (deneme anahtarı `stellarkino-deployer`).
2. Ücretleri ödeyecek `stellarkino-sponsor` deneme anahtarını oluşturur, USDC güven hattını açar.
3. Fabrika adresini `app/wrangler.toml` dosyasına yazar.
4. Cloudflare'e giriş ister (tarayıcı açılır) ve siteyi yayınlar.
5. Sponsor anahtarını ve rastgele HMAC anahtarını Cloudflare gizli değişkeni olarak kaydeder.
6. Sonuçları `deploy/testnet.txt` dosyasına ekler.

Son adımda sponsor adresine https://faucet.circle.com üzerinden testnet USDC gönderilir; sitedeki "20 deneme USDC'si al" düğmesi bu bakiyeden verir.

### Diller ve güncelleme

Site Türkçe, İngilizce, Almanca ve Fransızca açılır. Dil, sağ üstteki menüden seçilir ve tarayıcıda saklanır; ilk açılışta tarayıcının dili kullanılır. Sunucunun hata mesajları da seçilen dilde döner (`x-lang` başlığı). Çeviriler: `app/public/i18n.js` (site) ve `app/src/messages.js` (sunucu).

Canlı site: https://stellarkino.kinoagent.xyz (workers.dev adresi kapalı). Kod değişince `scripts\SITE-GUNCELLE.bat` siteyi yeniden yükler; kontratlara ve Cloudflare'daki gizli değerlere dokunmaz.

### Arayüz

Yayın platformlarından tanıdık bir düzen: üstte öne çıkan gösterim, altında yana kayan sıralar (biletlerim, yaklaşan gösterimler, klasikler), karta basınca büyüyen ayrıntı penceresi. Gösterimler giriş yapmadan da görünür, bilet almak için passkey istenir.

- Kayan sıralar: [Swiper](https://github.com/nolimits4web/swiper) 14.5.0 (MIT), yalnızca kullanılan modüllerle `app/public/vendor` içinde. Dışarıdan betik yüklenmez, CSP değişmedi.
- Afişler: `app/public/posters.js` her oda için adından özgün bir sahne çizer, gerçek film afişi kullanılmaz.
- Yazı tipi: Figtree (OFL), `app/public/fonts`.

### İzleme odası

Bilet sahibi "Odaya gir" deyince passkey ile imza atar, sunucu imzayı doğrular ve bileti Stellar üzerinden okur. Oda bir Cloudflare Durable Object'tir (`app/src/salon.js`): video saati, sohbet, tepkiler ve izleyici listesi oradadır.

- Film gösterim saatinde kendiliğinden başlar. Sunucu (host) durdurur ya da sararsa herkeste aynısı olur.
- İade gösterime kadar açık olduğu için video o ana kadar izleyicilere verilmez. Başlangıçta içeridekilerin bileti zincirden yeniden okunur, iade edenler çıkarılır.
- Bir bilet aynı anda tek ekranda açılır. Oda, gösterimden 24 saat sonra kapanır.
- Videolar YouTube'un resmi oynatıcısıyla açılır, site video barındırmaz.

### Testler

```
cargo test                      # 49 Rust testi (kasa 28, cüzdan 17, fabrika 4)
cd app && npm install && npm test   # 39 JavaScript testi
```

Cüzdan testleri gerçek yetki kontrolüyle (taklit yok) passkey ile bilet alma, iade ve saldırgan passkey'in reddini sınar. `tests/js_uyumu.rs`, JavaScript tarafının ürettiği imzalı bir yetkinin kontratta geçtiğini doğrular.

## Sorumluluk reddi ve gizlilik

- StellarKino bir hackathon için yapılmış deneme ürünüdür. Yalnızca Stellar testnet üzerinde çalışır. Buradaki USDC ve EURC test parasıdır, gerçek değeri yoktur. Cüzdanına gerçek para gönderme.
- Hizmet olduğu gibi sunulur, hiçbir garanti verilmez. Kontratlar bağımsız denetimden geçmedi. Site, odalar ve testnet kayıtları haber verilmeden silinebilir. Passkey'ini kaybedersen cüzdanına erişemezsin.
- Videolar YouTube'da durur ve YouTube'un oynatıcısıyla açılır, StellarKino video barındırmaz. Odayı kuran kişi, videoyu gösterme ve bilet satma hakkına sahip olmaktan sorumludur. Sohbette yazılanlardan yazan kişi sorumludur.
- Sakladıklarımız: passkey'inin açık anahtarı, oda adları ve oda sürdükçe izleme odasındaki sohbet. Kötüye kullanımı önlemek için IP adresin günlük sınırlarda ve sunucu kayıtlarında kullanılır. Cüzdan adresin ve işlemlerin Stellar ağında herkese açıktır. Parmak izin veya yüzün bize ulaşmaz, cihazında kalır.
- StellarKino bağımsız bir projedir. Stellar Development Foundation, Circle veya YouTube ile bağlantısı yoktur. Buradaki hiçbir şey yatırım tavsiyesi değildir. Soru ve kaldırma talepleri için: smeagol@kinoagent.xyz
