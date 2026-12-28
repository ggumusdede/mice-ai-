# Alan adı (domain) kurulumu — adım adım (ürün sahibi yapar)

> Kural (ürün sahibi, 28.12.2026): alan adı ve DNS hesabı **yalnız ürün sahibinde** kalır; developer'a hesap erişimi verilmez.
> Sunucu kurulunca developer'dan yalnız sunucunun **IP adresi** istenir; kaydı ürün sahibi girer.
> Alan adı: **`worldmiceclub.com`** (ürün sahibi teyidi 28.12.2026). Aşağıda `ALANADI` = `worldmiceclub.com`.
> E-posta sağlayıcısı: **Google Workspace** (ürün sahibi kararı 28.12.2026) — §2a uygulanır, §2b yalnız bilgi için.

## Başlangıç durumu (dışarıdan kontrol, 28.12.2026)
| Kayıt | Değer | Anlamı |
|---|---|---|
| NS | `ns69/ns70.domaincontrol.com` | DNS GoDaddy'de yönetiliyor — kayıtlar GoDaddy → DNS sayfasından girilir |
| A `@` | `3.33.251.168`, `15.197.225.128` | GoDaddy'nin park/yönlendirme sayfası (site yok) |
| CNAME `www` | `worldmiceclub.com` | Kök adrese gidiyor |
| MX | `smtp.secureserver.net`, `mailstore1.secureserver.net` | GoDaddy varsayılanı; Google Workspace'te **silinecek** |
| TXT (SPF) / `_dmarc` | yok | Eklenecek |
| `app.` | yok | Sunucu gelince |

## Bilinen durum (ürün sahibi, 28.12.2026)
- **Tanıtım web sitesi:** Mert yazdı, henüz yayında değil; yakında canlıya alınacak → kök adres `worldmiceclub.com` + `www.`
  Mert'ten yalnız **hedef** istenir (sunucu IP'si ya da barındırma sağlayıcısının verdiği CNAME/A değerleri); kaydı ürün sahibi girer.
  Barındırma sağlayıcısı "nameserver'ları bize taşıyın" derse **kabul edilmez** (DNS'in tamamı başka hesaba geçer, e-posta kayıtları
  dahil); A/CNAME ile bağlanır. Uygulama ayrı adreste kalır: `app.worldmiceclub.com`.
- **Şirket Gmail'i:** `worldmiceclub@gmail.com` (ürün sahibinin açtığı, yalnız WMC için). Rolü: **kurtarma ve yedek yönetici adresi**
  (GoDaddy, Google Workspace, Apple/Google geliştirici hesaplarının kurtarma e-postası). Müşteriye/tedarikçiye giden yazışma ve
  uygulamanın gönderdiği e-postalar **alan adlı** adreslerden yapılır (`@worldmiceclub.com`): Gmail adresine SPF/DKIM/DMARC
  bağlanamaz, kurumsal müşteride güven ve spam filtresi açısından zayıf kalır.

## Adım 1 — Alan adını korumaya al (GoDaddy, ~5 dk)
1. GoDaddy → **Hesap ayarları → Giriş ve PIN**: **İki adımlı doğrulama** açık (telefon uygulaması tercih edilir, SMS değil).
2. **Alan adlarım → ALANADI → Ayarlar**:
   - **Otomatik yenileme: Açık** (kayıtlı kartın son kullanma tarihini kontrol et).
   - **Alan adı kilidi (Domain lock): Açık**.
   - **Gizlilik koruması (Privacy): Açık** (whois'te kişisel bilgilerin görünmez).
3. Hesapta **"Teslim edilmiş erişim" (Delegate access)** listesinde kimse olmamalı.

## Adım 2 — Kurumsal e-posta aç (seçim: Google Workspace **veya** Microsoft 365)
Önerilen adresler: `gokhan@` (kişisel), `destek@` (müşteri), `bildirim@` (uygulamanın gönderdiği uyarılar), `dmarc@` (rapor; takma ad olabilir).

### 2a. Google Workspace seçilirse
1. workspace.google.com → kaydol → ALANADI'nı gir → "Alan adınızı doğrulayın" adımında Google bir **TXT** kaydı verir.
2. GoDaddy → ALANADI → **DNS** → Kayıt ekle:

| Tür | Ad | Değer | Not |
|---|---|---|---|
| TXT | `@` | `google-site-verification=…` (Google'ın verdiği) | Sahiplik doğrulama |
| MX | `@` | `smtp.google.com` · öncelik `1` | GoDaddy'nin varsayılan MX kayıtları **silinir** |
| TXT | `@` | `v=spf1 include:_spf.google.com ~all` | Yalnız **bir** SPF kaydı olmalı |
| TXT | `google._domainkey` | Google Yönetici → Gmail → **E-postanın kimliğini doğrula** sayfasından | DKIM (MX'ten ~48 saat sonra üretilebilir) |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@ALANADI` | 2–4 hafta sonra `p=quarantine` |

### 2b. Microsoft 365 seçilirse
1. Microsoft 365 Yönetim merkezi → **Ayarlar → Etki alanları → Ekle** → ALANADI. GoDaddy için "otomatik kur" teklif edilir:
   **kabul etme**, kayıtları elle gir (ne eklendiğini bilelim).

| Tür | Ad | Değer |
|---|---|---|
| TXT | `@` | `MS=ms…` (Microsoft'un verdiği) |
| MX | `@` | `ALANADI-com.mail.protection.outlook.com` (Microsoft'un gösterdiği tam değer) · öncelik `0` |
| TXT | `@` | `v=spf1 include:spf.protection.outlook.com ~all` |
| CNAME | `autodiscover` | `autodiscover.outlook.com` |
| CNAME | `selector1._domainkey` / `selector2._domainkey` | Defender → DKIM sayfasındaki değerler |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@ALANADI` |

## Adım 3 — Adres planı (şimdi kayıt girilmez; sunucu gelince)

| Adres | Ne | Kayıt (sunucu gelince) |
|---|---|---|
| `ALANADI`, `www.` | Tanıtım sayfası | A → sunucu IP (veya tanıtım sitesi sağlayıcısı) |
| `app.` | Uygulama (web + mobil API) | A → sunucu IP |
| `status.` (isteğe bağlı) | Durum sayfası | Sonra |
| CAA `@` | `0 issue "letsencrypt.org"` | Sertifikayı yalnız Let's Encrypt verebilir |

Sunucu kurulunca: `.env` içinde `PUBLIC_BASE_URL=https://app.ALANADI`, `WEBAUTHN_RP_ID=app.ALANADI`
(Face ID anahtarları bu ada bağlanır — **sonradan değiştirmek kullanıcıların Face ID'yi yeniden kaydetmesi demek**, bu yüzden ad baştan sabitlenir).

## Adım 4 — Kontrol
Kayıtlar girildikten sonra (yayılma 5 dk – birkaç saat): developer/Claude dışarıdan NS, MX, SPF, DKIM, DMARC kayıtlarını kontrol eder;
test e-postası Gmail'e gönderilir → "Orijinali göster"de SPF/DKIM/DMARC **PASS** görülmeli.

## Kayıt
| Tarih | Adım | Kim | Durum |
|---|---|---|---|
| | 1 Koruma | Ürün sahibi | ⏳ |
| | 2 E-posta | Ürün sahibi | ⏳ |
| | 3 Adres planı | — | Sunucu bekliyor (roadmap 33 → 34) |
| | 4 Kontrol | Claude | ⏳ |
