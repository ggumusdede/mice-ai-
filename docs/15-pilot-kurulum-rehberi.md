# 15 — Pilot kurulum rehberi (World MICE Club)

Bu rehber, tek bir acentada **2 haftalık pilot** için uygulamayı bir sunucuya kurmayı anlatır. İki okuyucu içindir:
**ürün sahibi** (kararları verir, hesapları açar) ve **sistem yöneticisi** (komutları çalıştırır).
Adresler: uygulama `https://app.worldmiceclub.com`; `worldmiceclub.com` tanıtım sitesidir (bu rehberin konusu değil).

Etiketler: **[Ürün kararı]** sahibin kararı, **[Doğrulanmalı]** uzman / sağlayıcı ile teyit edilmeli, **[EKSİK]** depoda yok (bölüm 9).

> Önemli: Bu rehber depoda **bugün olanı** anlatır. Gerçek (demo olmayan) acenta kaydı ve ilk yönetici için hazır bir komut
> yoktur. Bu, pilot öncesi kapatılması gereken bir eksiktir (bölüm 5.3 ve 9).

---

## 1. Ne gerekiyor (kontrol listesi)

| # | Gereken | Kim | Not |
|---|---|---|---|
| 1 | Sunucu (VPS) | Sahip açar, sysadmin kurar | Aşağıdaki boyut tablosu. Bölge: **AB varsayılan**, kurumsal müşteri için TR seçeneği (karar S-05, `docs/12`). Sağlayıcı ve fiyat: [Doğrulanmalı]. Yurt dışı aktarım ve KVKK yönünden avukat teyidi [Doğrulanmalı]. |
| 2 | Alan adı ve DNS | Sahip | `app.worldmiceclub.com` için sunucunun IP'sine **A** (IPv4) ve varsa **AAAA** (IPv6) kaydı |
| 3 | E-posta gönderimi | Sahip | Seçenek A: SMTP (Google Workspace SMTP relay veya M365 "Send As"). Seçenek B: Google / Microsoft OAuth uygulaması (her kullanıcı kendi kutusunu bağlar). OAuth **henüz canlı hesapla denenmedi**; pilot için SMTP önerilir. Alan adı için SPF + DKIM + DMARC şart. |
| 4 | Anthropic API anahtarı | Sahip | console.anthropic.com. Anahtar yoksa sistem sahte (mock) yapay zekâ ile çalışır; pilotta işe yaramaz. |
| 5 | WhatsApp / SMS (isteğe bağlı) | Sahip | Meta WhatsApp Cloud API + onaylı şablonlar, SMS ağ geçidi. İkisi de **canlı denenmedi** [Doğrulanmalı]. Pilotta zorunlu değil; kapalı bırakın (`MESSAGING_PROVIDER=outbox`). |
| 6 | Google Workspace / Entra uygulaması (SSO, isteğe bağlı) | Sahip | Google ile giriş istenirse. Pilotta şifre + Face ID yeterli. |
| 7 | Apple Developer + Google Play hesapları | Sahip | **Sonra.** Mağaza uygulaması pilotun ön koşulu değil; pilot web (PWA) ile yapılır. Ayrıntı: `docs/13`. |
| 8 | Yedek için ikinci konum | Sahip + sysadmin | Farklı sağlayıcıda nesne deposu (S3 uyumlu) veya ikinci sunucu. |
| 9 | KVKK aydınlatma metni | Sahip + avukat | Metin hazır olmalı; bölüm 8'de link yeri var. |

**Sunucu boyutu (tek acenta, pilot):** [Doğrulanmalı — yük altında ölçülmedi]

| Kaynak | Asgari | Önerilen |
|---|---|---|
| CPU | 2 vCPU | 4 vCPU |
| RAM | 4 GB | 8 GB (Docker derlemesi ve PDF üretimi bellek ister) |
| Disk | 40 GB SSD | 80 GB SSD (Postgres + yedekler + imajlar) |
| İşletim sistemi | Ubuntu 24.04 LTS | aynı |

---

## 2. Sunucu hazırlığı

Sunucuya ilk kez `root` ile girin, sonra bir daha root ile girmeyin.

### 2.1 Güncelle ve deploy kullanıcısı aç

```bash
apt update && apt -y upgrade
adduser --disabled-password --gecos "" deploy
usermod -aG sudo deploy
mkdir -p /home/deploy/.ssh && cp ~/.ssh/authorized_keys /home/deploy/.ssh/
chown -R deploy:deploy /home/deploy/.ssh && chmod 700 /home/deploy/.ssh && chmod 600 /home/deploy/.ssh/authorized_keys
```

Başka bir terminalde `ssh deploy@SUNUCU_IP` ile girebildiğinizi **doğrulayın**, sonra:

### 2.2 SSH'ı sıkılaştır (yalnız anahtarla giriş)

```bash
sudo sed -i 's/^#\?PermitRootLogin.*/PermitRootLogin no/; s/^#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
sudo systemctl restart ssh
```

### 2.3 Güvenlik duvarı: yalnız 22, 80, 443

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
sudo ufw status
```

> Docker, yayınlanan portları ufw'yi **atlayarak** açar. Bu yüzden bölüm 3.4'te web portunu `127.0.0.1`'e bağlıyoruz.
> Veritabanı portu zaten yayınlanmıyor (kontrol: `sudo ss -tlnp` çıktısında 5432 görünmemeli).

### 2.4 Otomatik güvenlik güncellemeleri

```bash
sudo apt -y install unattended-upgrades fail2ban
sudo dpkg-reconfigure -plow unattended-upgrades     # "Yes"
sudo timedatectl set-timezone Europe/Istanbul
```

### 2.5 Docker + compose eklentisi

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker deploy
exit   # çıkıp yeniden girin ki grup etkinleşsin
docker --version && docker compose version
```

---

## 3. Uygulamayı kurma

### 3.1 Depoyu çek (özel GitHub deposu, deploy anahtarı)

```bash
ssh-keygen -t ed25519 -f ~/.ssh/mice_deploy -N "" -C "mice-deploy"
cat ~/.ssh/mice_deploy.pub
```

Çıkan satırı GitHub'da: depo → Settings → Deploy keys → Add deploy key (**salt okunur**, "Allow write" kapalı).

```bash
cat >> ~/.ssh/config <<'CFG'
Host github.com
  IdentityFile ~/.ssh/mice_deploy
  IdentitiesOnly yes
CFG
sudo mkdir -p /opt/mice && sudo chown deploy:deploy /opt/mice
git clone git@github.com:ORG/REPO.git /opt/mice      # ORG/REPO yerine gerçek depo
cd /opt/mice
git tag -l; git log --oneline -1                      # hangi sürümü kurduğunuzu not edin
```

### 3.2 `.env` dosyasını hazırla

```bash
cd /opt/mice
cp .env.example .env
chmod 600 .env
```

**Sırları üretme** (her biri ayrı, hepsini bir parola yöneticisine kaydedin):

```bash
openssl rand -base64 48        # her sır için bir kez çalıştırın
```

> `.env` içinde `$` veya boşluk içeren değer kullanmayın. `openssl rand -base64 48` çıktısı güvenlidir.
> **Bir kez yazılan şifreleme anahtarlarını (`GUEST_DATA_KEY`, `OUTBOX_DATA_KEY`, `MAIL_TOKEN_KEY`) sonradan değiştirmeyin ve kaybetmeyin:
> anahtar kaybı = şifreli verinin kaybı.** Yedeklerini `.env`'den ayrı, güvenli bir yerde saklayın.

**ZORUNLU değişkenler (üretim):**

| Değişken | Değer / nasıl üretilir |
|---|---|
| `NODE_ENV` | `production` (compose bunu zaten kurar; yine de `.env`'de yazın) |
| `POSTGRES_PASSWORD` | `openssl rand -base64 48` (veritabanı yönetici şifresi; yalnız migrate / yedek kullanır) |
| `APP_DB_PASSWORD` | `openssl rand -base64 48` (`mice_app` rolü; API ve worker bunu kullanır) |
| `JWT_SECRET` | `openssl rand -base64 48` (en az 32 karakter; yoksa API açılmaz) |
| `GUEST_DATA_KEY` | `openssl rand -base64 48` (misafir kişisel verisi şifreleme; yoksa API açılmaz) |
| `OUTBOX_DATA_KEY` | `openssl rand -base64 48` (gönderilmemiş e-postaların şifreli kopyası; boşsa `GUEST_DATA_KEY` kullanılır, **ayrı** üretin) |
| `PUBLIC_BASE_URL` | `https://app.worldmiceclub.com` (tedarikçi / müşteri / rooming linklerinin başı) |
| `CORS_ORIGIN` | `https://app.worldmiceclub.com` (mağaza uygulaması sonra eklenecek: `,capacitor://localhost,https://localhost`) |
| `WEBAUTHN_RP_ID` | `app.worldmiceclub.com` (şemasız, yalnız alan adı) |
| `WEBAUTHN_ORIGIN` | `https://app.worldmiceclub.com` |
| `WEBAUTHN_RP_NAME` | `World MICE Club` |
| `TRUST_PROXY` | `1` (Caddy / nginx arkasında; gerçek istemci IP'si için) |
| `ANTHROPIC_API_KEY` | Anthropic konsolundan |
| `AI_PROVIDER` | `claude` (kodda: anahtar varsa ve değer `mock` değilse gerçek Claude kullanılır; **`.env.example`'daki `mock` değerini mutlaka değiştirin**) |
| `TZ` | `Europe/Istanbul` (**[EKSİK]**: `.env.example`'da yok; compose'a geçirilmiyor, bkz. bölüm 9. Sunucu saati yine de `Europe/Istanbul` olsun) |

**Sistem ayarları (varsayılan iyi, gözden geçirin):**

| Değişken | Öneri |
|---|---|
| `LOG_LEVEL` | `info` |
| `JWT_TTL` | `8h` (compose'ta eski ad `JWT_EXPIRES_IN`, varsayılan `12h`) |
| `WORKER_INTERVAL_MS` | `300000` |
| `LOGIN_RATE_LIMIT`, `PUBLIC_RATE_LIMIT` | `20`, `60` |
| `WEB_PORT` | `8080` (aşağıda yalnız yerel arayüze bağlanır) |
| `ALLOW_DEV_BIOMETRIC` | **boş bırakın** (bölüm 8) |
| `MIGRATE_ON_START` | `0` (compose zaten ayrı `migrate` servisi çalıştırır) |

**E-posta (SMTP önerilir):**

| Değişken | Değer |
|---|---|
| `EMAIL_PROVIDER` | `smtp` (`outbox` = hiç gönderme, yalnız kayıt) |
| `EMAIL_SEND_MODE` | `immediate` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | sağlayıcıdan (587 = STARTTLS) |
| `SMTP_SECURE` | boş (587) veya `true` (465) |
| `EMAIL_REPLY_ADDRESS` | ör. `replies@acenta.com` (yanıtları projeye bağlamak için; isteğe bağlı) |
| `EMAIL_MESSAGE_ID_DOMAIN` | acentanın alan adı (isteğe bağlı) |

Mesajlar **her zaman sorumlu kişinin kendi adresinden** gider; SMTP hesabının kullanıcı adına gönderim izni olmalı (SPF/DKIM/DMARC).

**İsteğe bağlı (pilotta kapalı bırakılabilir):**

| Değişken | Ne işe yarar |
|---|---|
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web bildirimi. Üret: `docker compose run --rm api npm run vapid:generate` (**[Doğrulanmalı]**: konteynerde `npm` yoksa sysadmin geçici olarak depodan `npm ci && npm run vapid:generate -w apps/api` çalıştırır). Bir kez üretin; değişirse abonelikler düşer. `VAPID_SUBJECT=mailto:ops@acenta.com` |
| `WEB_PUSH_MINIMAL_PAYLOAD` | `1` → bildirimde proje bilgisi yok |
| `OAUTH_GOOGLE_*`, `OAUTH_MICROSOFT_*`, `MAIL_TOKEN_KEY`, `MAIL_OAUTH_REDIRECT_BASE` | Kişi başı Gmail / Outlook bağlama ve SSO. `MAIL_TOKEN_KEY`: `openssl rand -base64 48`. **Compose bunları konteynere geçirmiyor** [EKSİK] |
| `MESSAGING_PROVIDER=whatsapp_cloud`, `WHATSAPP_*`, `SMS_*`, `CRITICAL_FALLBACK` | WhatsApp / SMS. Aynı geçirme eksiği geçerli. Canlı denenmedi |
| `INBOUND_EMAIL_SECRET`, `INBOUND_EMAIL_TENANT` | Gelen e-posta webhook'u. Acenta başına sır **yönetici arayüzünden / API'den** (`POST /api/inbound-channels`) üretilir; `.env` değeri yalnız yedek ve `INBOUND_EMAIL_TENANT` varsayılanı `demo`. Pilotta gelen yanıtları elle yapıştırmak yeterli. Üretmek gerekirse: `openssl rand -base64 48` |
| `RATE_LIMIT_REDIS_URL` | Yalnız birden çok API kopyasında. Pilotta boş |
| `APNS_*`, `FCM_*`, `NATIVE_PUSH_*` | Mağaza uygulaması (sonra, `docs/13`) |
| `BACKUP_*` | Bölüm 6.2 |

### 3.3 Tek dosyada kontrol

```bash
cd /opt/mice
docker compose config -q && echo "compose dosyası geçerli"
grep -E '^(JWT_SECRET|GUEST_DATA_KEY|APP_DB_PASSWORD|POSTGRES_PASSWORD)=' .env | sed 's/=.*/=***/'
```

Her satırda `***` görmelisiniz; `change-me` içeren değer kalmamalı.

### 3.4 Web portunu yalnız yerel arayüze bağla

`docker-compose.yml` web portunu tüm arayüzlere açar. Dosyayı **değiştirmeden**, bir override dosyası ekleyin
(Docker Compose 2.24 veya üstü):

```bash
cat > docker-compose.override.yml <<'YML'
services:
  web:
    ports: !override
      - "127.0.0.1:8080:8080"
YML
```

(Bu dosya depoya girmez; sunucuda kalır. Başka porta ihtiyaç varsa `8080`'i değiştirin.)

---

## 4. HTTPS (otomatik sertifika)

Önerilen: **Caddy** (sertifikayı kendisi alır ve yeniler). Önce DNS kaydının (`app.worldmiceclub.com` → sunucu IP) yayıldığını
doğrulayın: `dig +short app.worldmiceclub.com`.

### 4.1 Caddy kurulumu (Ubuntu)

```bash
sudo apt -y install debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt -y install caddy
```

### 4.2 Tam Caddyfile

`sudo nano /etc/caddy/Caddyfile` (içeriği değiştirin):

```caddy
{
	email ops@worldmiceclub.com
}

app.worldmiceclub.com {
	encode zstd gzip

	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		X-Content-Type-Options "nosniff"
		Referrer-Policy "strict-origin-when-cross-origin"
		-Server
	}

	# Yüklemeler (25 MB'a kadar) ve yapay zekâ ile belge okuma uzun sürebilir
	request_body {
		max_size 26MB
	}

	reverse_proxy 127.0.0.1:8080 {
		transport http {
			response_header_timeout 190s
		}
	}
}
```

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
curl -I https://app.worldmiceclub.com/healthz      # 200 ve "ok"
```

> `X-Forwarded-For` / `X-Forwarded-Proto` başlıklarını Caddy kendisi ekler; `.env`'de `TRUST_PROXY=1` olmalı.
> İçerideki nginx, CSP ve diğer güvenlik başlıklarını zaten ekler; Caddy yalnız HSTS gibi ek başlık koyar.

**HSTS uyarısı:** HSTS bir kez açılınca tarayıcılar bir yıl boyunca yalnız HTTPS'e gider. Sertifika çalıştığından emin olmadan açmayın.

### 4.3 Alternatif: nginx + certbot

```bash
sudo apt -y install nginx certbot python3-certbot-nginx
sudo tee /etc/nginx/sites-available/mice >/dev/null <<'NGX'
server {
  listen 80;
  server_name app.worldmiceclub.com;
  client_max_body_size 26m;
  location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 190s;
  }
}
NGX
sudo ln -s /etc/nginx/sites-available/mice /etc/nginx/sites-enabled/mice
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d app.worldmiceclub.com --redirect -m ops@worldmiceclub.com --agree-tos
sudo certbot renew --dry-run
```

### 4.4 Uygulama linkleri (`.well-known`)

İçerideki nginx şu iki dosyayı **yönlendirmesiz** ve `application/json` olarak sunar; proxy bunları değiştirmemeli:

- `https://app.worldmiceclub.com/.well-known/apple-app-site-association`
- `https://app.worldmiceclub.com/.well-known/assetlinks.json`

Depodaki dosyalar (`apps/web/public/.well-known/`) şu an **yer tutucu** içerir (`TEAMID1234`, sıfırlardan oluşan parmak izi).
Gerçek değerler mağaza hesapları açılınca girilir: Apple **Team ID** ve Google Play **Uygulama imzalama SHA-256 parmak izi**
(Play Console → Uygulama bütünlüğü). Değiştirip yeniden derleyin (bölüm 6.5). Pilot web ile yapıldığı için **şimdi doldurmak gerekmez**.
Kontrol: `curl -sI https://app.worldmiceclub.com/.well-known/assetlinks.json | head -5` (200, `application/json`).

---

## 5. İlk çalıştırma

### 5.1 Servisleri başlat

```bash
cd /opt/mice
docker compose up -d --build                 # db → migrate (tek sefer) → api → web
docker compose --profile worker up -d        # worker'ı da başlat (bölüm 6.1)
docker compose ps
docker compose logs migrate | tail -20       # migration'lar uygulandı, hata yok
curl -s http://127.0.0.1:8080/api/ready      # 200 beklenir
curl -s https://app.worldmiceclub.com/api/health
```

`migrate` servisi ayrıca `mice_app` rolünün şifresini `APP_DB_PASSWORD` yapar. Elle yeniden çalıştırmak: `docker compose run --rm migrate`.

### 5.2 Demo verisini ASLA üretimde çalıştırmayın

> **Çalıştırmayın:** `docker compose run --rm api seed` ve özellikle `seed --reset`.
> `seed` herkesin bildiği şifreyle (`demo1234`) beş demo kullanıcı ve demo projeler kurar. `--reset` ise **tüm şemayı siler**.
> Gerçek veri varken `--reset` felakettir.

### 5.3 Gerçek acenta ve ilk yönetici [EKSİK]

Depoda, gerçek bir acenta (kiracı) ve ilk yönetici kullanıcıyı güvenle oluşturan **hazır bir komut veya ekran yoktur**:

- Kiracı yalnız `apps/api/src/db/seed-data.ts` içindeki `seedBaseTenant` ile açılıyor; bu işlev demo kullanıcılar, demo tedarikçiler,
  demo müşteriler ve fiyat geçmişi ekliyor.
- Kullanıcı oluşturma / davet için API uç noktası yok (yalnız `GET /api/users` ve `PATCH /api/users/:id`).

Bu nedenle pilottan **önce** küçük bir "üretim açılış" komutu yazılmalıdır (geliştirici işi, bölüm 9, madde 1):
kiracıyı (`tenants`), varsayılan kuralları (`DEFAULT_RULES`), ilk yöneticiyi (rastgele şifre, ilk girişte değişim) ve boş
liste tablolarını açacak; demo kaydı eklemeyecek.

**Geçici ve riskli yol (yalnız geliştirici gözetiminde; önerilmez):** `docker compose run --rm api seed` bir `demo` kiracısı açar.
Demo kullanıcıları ve verisini silmek mümkün değildir (silinmez kayıt ilkesi), yalnız pasife çekilir. Gerçek pilot için bu yolu
**kullanmayın**; açılış komutunu bekleyin. Pilotun yapıldığı sunucu boşken (`tenants` tablosu boş) açılış komutu çalıştırılacaktır.

### 5.4 Açılıştan sonra yapılacaklar (yönetici ekranlarından)

Komut hazır olunca, yönetici ile giriş yapın ve sırayla:

1. **Parolayı değiştir** (Profil → şifre; en az 10 karakter).
2. **Face ID / cihaz anahtarı:** Profil → "Face ID / cihaz anahtarı ekle" (şifreyle yeniden doğrulama ister). Her yönetici ve her imzalamaya yetkili kişi
   kendi telefonunda ve bilgisayarında bunu yapar. Para, sözleşme ve müşteri teklifi onayları bunsuz çalışmaz.
   Telefonda: sayfayı **Safari / Chrome ile `https://app.worldmiceclub.com` adresinden** açın, ana ekrana ekleyin. WebAuthn için alan adı ile
   `WEBAUTHN_RP_ID` birebir aynı olmalı.
3. **Ana para birimi** (TL / EUR / USD): Ayarlar → ana para birimi (`POST /api/settings/base-currency`). Yeni projelere uygulanır; var olan projeler eski para biriminde kalır.
4. **Kurallar** (Yönetim → Kurallar): markup hedefi (%15 varsayılan), onay eşikleri, iş saatleri, opsiyon süreleri. **IATA sorusu** ("IATA'nız var mı?": bilinmiyor / yok / var) yanıtlanır.
5. **Resmi tatiller:** Kurallarda "Türkiye resmi tatillerini otomatik ekle" açık olsun; `GET /api/calendar/holidays?year=2027` ile (veya takvim ekranından) yılı kontrol edin. Acentaya özel kapalı günleri iş saatleri ayarına ekleyin. Dini bayram tarihleri her yıl [Doğrulanmalı].
6. **Kur:** TCMB günlük kuru worker ile gelir (bölüm 6.1). İlk gün elle kontrol edin: `docker compose run --rm api npm run fx:tcmb` [Doğrulanmalı: konteynerde npm betiği]; olmazsa Kurlar ekranından elle girin.
7. **Kullanıcıları ekle:** her ekip üyesi için rol (satış, operasyon, saha, finans, yönetici) ve yetki düzeyi. Şu an kullanıcı ekleme ekranı/uç noktası yok [EKSİK], madde 2.
8. **Şifre ile giriş politikası ve SSO:** bölüm 8.
9. **E-posta denemesi:** kendinize bir test e-postası gönderen bir işlem yapın; `docker compose logs api | grep -i smtp`. Gelen kutusuna ve gönderen adresine bakın.
10. **Yönetici bildirimleri:** Profil → "Bildirimleri aç" (iPhone: önce ana ekrana ekleyin).

---

## 6. Günlük işletim

### 6.1 Worker (arka plan işleri)

Worker şunları yapar: tedarikçi RFQ hatırlatma **kartı** (otomatik gönderim yok, yönetici onaylar), takip görevleri,
TCMB günlük kur (15:45), 08:30 / 18:00 özet bildirimleri, e-posta yeniden denemeleri, KVKK anonimleştirme.

```bash
docker compose --profile worker up -d       # sunucu yeniden başlasa da kalkar (restart: unless-stopped)
docker compose logs -f --tail=50 worker
```

> Worker profili her `docker compose` komutunda belirtilmezse `docker compose up -d` onu **durdurmaz** ama yeniden oluşturmaz.
> Güncelleme komutlarında hep `--profile worker` ekleyin (bölüm 6.5).

### 6.2 Yedekleme

Hedef (`docs/07` §14): günlük yedek, 35 gün; aylık yedek 12 ay; **farklı sağlayıcıya** kopya; şifreli. Betik tek geçerli yedek hattıdır.

```bash
sudo apt -y install postgresql-client-16 gnupg
sudo mkdir -p /var/backups/mice && sudo chown deploy:deploy /var/backups/mice
```

Yedek için ayrı bir parola ve GPG anahtarı kullanın. GPG açık anahtarını sunucuya, **gizli anahtarı ise sunucu dışında** saklayın:

```bash
gpg --import yedek-acik-anahtar.asc            # sunucuda yalnız açık anahtar
```

Veritabanı konteynerde olduğundan yedek betiğine host üzerinden bağlanabilmesi için `db`'nin IP'sini kullanın. En basit yol: yedeği
konteynerde alıp host'a yazmak yerine, betiği şu şekilde çalıştırın (**[Doğrulanmalı]**; `db` portu dışarı açık değil, bu yüzden
Docker ağ IP'si gerekir):

```bash
DBIP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' mice-db-1)
set -a; . /opt/mice/.env; set +a
BACKUP_DATABASE_URL="postgres://postgres:${POSTGRES_PASSWORD}@${DBIP}:5432/mice" \
BACKUP_DIR=/var/backups/mice BACKUP_RETENTION_DAYS=35 BACKUP_GPG_RECIPIENT=yedek@worldmiceclub.com \
  /opt/mice/scripts/backup.sh
```

Bu komutları `/opt/mice/scripts/backup-cron.sh` gibi tek bir dosyaya koymak ve cron'dan çağırmak önerilir (şu an depoda yok, bölüm 9):

```bash
crontab -e
15 2 * * * /opt/mice/scripts/backup-cron.sh >> /var/log/mice-backup.log 2>&1
```

**Sunucu dışı kopya** (her yedekten sonra):

```bash
# örnek: S3 uyumlu depo (rclone). Bucket'ta sürümleme ve silme koruması (object lock) açık olsun.
rclone copy /var/backups/mice remote:mice-yedek --include 'mice-*.dump.gpg*'
```

**Aylık geri yükleme testi** (docs/07 üç ayda bir istiyor; pilotta **aylık** yapın, süreyi not edin):

```bash
docker compose exec db psql -U postgres -c "CREATE DATABASE mice_restore"
RESTORE_DATABASE_URL="postgres://postgres:${POSTGRES_PASSWORD}@${DBIP}:5432/mice_restore" \
  /opt/mice/scripts/restore.sh /var/backups/mice/mice-<TARİH>.dump.gpg
# beklenen: tablolar yüklenir; sonra mice_app şifresi + yeni migration'lar:
docker compose run --rm -e MIGRATION_DATABASE_URL="postgres://postgres:${POSTGRES_PASSWORD}@db:5432/mice_restore" migrate
docker compose exec db psql -U postgres -d mice_restore -c "SELECT count(*) FROM projects"
docker compose exec db psql -U postgres -c "DROP DATABASE mice_restore"
```

Sonuç (süre, sayım) bir deftere yazılır. **Canlı veritabanının üzerine geri yüklemeyin.** Yedekler şifreli misafir kişisel verisi içerir:
yalnız gerekli kişiler erişsin; saklama süresi dolunca silinsin. GPG özel anahtarının kaybı yedeklerin kaybıdır.

### 6.3 Log

```bash
docker compose logs -f --tail=100 api
docker compose logs --since 1h api | grep -i '"level":50'     # hata (pino level 50)
docker compose ps
```

Loglar JSON'dur; parola, token, e-posta, telefon alanları `[redacted]` yazılır. Docker log boyutunu sınırlamak için
`/etc/docker/daemon.json` içine `{"log-driver":"json-file","log-opts":{"max-size":"20m","max-file":"5"}}` ekleyip
`sudo systemctl restart docker` çalıştırın.

### 6.4 Sağlık kontrolleri ve izleme

| Uç nokta | Anlamı |
|---|---|
| `GET /api/health` | Canlılık: her zaman 200; `db: up/down` alanına bakın |
| `GET /api/ready` | Hazırlık: DB yanıtlıyor + migration'lar tam; değilse 503 |

**Çalışma süresi izleme önerisi:** UptimeRobot, Better Stack veya benzeri bir ücretsiz hizmet; `https://app.worldmiceclub.com/api/ready`
adresini 1 dakikada bir sorgulasın; hata olunca sysadmin'e e-posta / SMS. Ayrıca disk doluluğu için:
`df -h /` ve haftalık `docker system df`. (Depoda izleme / alarm altyapısı yok, bölüm 9.)

### 6.5 Güncelleme

```bash
cd /opt/mice
./scripts/backup-cron.sh                     # önce yedek (bölüm 6.2); yoksa elle backup.sh
git fetch --tags && git pull --ff-only
docker compose --profile worker build
docker compose --profile worker up -d        # migrate servisi otomatik çalışır, sonra api ve worker yenilenir
docker compose logs migrate | tail -20
curl -s https://app.worldmiceclub.com/api/ready
```

Güncellemeyi **mesai dışında** yapın. Başarılı sürüm etiketini (`git rev-parse --short HEAD`) deftere yazın.
Eski imaj temizliği (ayda bir): `docker image prune -f`.

---

## 7. Pilot planı (2 hafta)

**Amaç:** talep → fiyatlı teklif süresinin ölçülmesi (hedef 2 iş günü), hata ve düzeltme sayısı, ekibin kullanım kolaylığı.
Pilot ekibi: 1 yönetici, 1–2 satış, 1 operasyon, 1 finans (+ saha, ihtiyaç halinde). Haftada bir 30 dk geri bildirim toplantısı.

| Gün | Yapılacak |
|---|---|
| **Hafta 0 (hazırlık)** | Bölüm 1–5 tamam; yedek + ilk geri yükleme testi yapıldı; açılış komutu çalıştı; yönetici Face ID kurdu; test e-postası gitti |
| **1** | Ekip eğitimi (1 saat): karar kutusu, yeni talep, onay kartları, Face ID. Herkes giriş yapar, şifre değiştirir. Tedarikçi ve müşteri listesi kontrol edilir |
| **2** | **İlk veri aktarımı:** Yönetim → Veri aktarımı (`DataImportPage`) ile son **18 ayın** tedarikçi, müşteri ve kapanmış proje / fiyat geçmişi içe alınır. Önce küçük bir dosyayla deneyin; satır hatalarını düzeltin, "incele" ve "onayla" |
| **3** | İçe aktarılan verinin örnek kontrolü: 10 tedarikçi, 10 fiyat satırı, 5 müşteri. Hatalı satırlar için not tutulur. Kurallar (markup hedefi, eşikler) acentanın gerçeğine göre ayarlanır |
| **4** | **Gerçek proje 1** başlar: gerçek bir müşteri talebi sisteme yapıştırılır (Adım 0). Talep saatini not edin |
| **5** | RFQ gönderimi (yönetici onay kartı), tedarikçi yanıtları, karşılaştırma. Hatırlatma kartları çıkıyor mu bakın |
| **6–7 (hafta sonu)** | Sistem açık kalır; kimse çalışmak zorunda değil. Pazartesi sabahı yedek ve log kontrolü |
| **8** | Proje 1: müşteri teklifi (Face ID ile yönetici onayı), gönderim. **Talep → teklif süresi** ölçülür. **Gerçek proje 2** başlar |
| **9** | Proje 1: müşteri onayı → sözleşme → karşılaştırma. Proje 2: RFQ |
| **10** | Proje 2 teklif; proje 1 operasyon (görevler, rooming linki, KVKK rızası) |
| **11** | **Gerçek proje 3** (isteğe bağlı) veya proje 1'in finans adımı (fatura, ödeme talebi, Mikro aktarım dosyası) |
| **12** | Finans ve kapanış: kâr-zarar, kapanış kontrolü, anket linki |
| **13** | Açık hataların ve isteklerin toplanması; kullanım anketi (ekip) |
| **14** | **Değerlendirme toplantısı:** ölçümler, kararı: devam / düzelt / durdur. Son yedek ve geri yükleme testi |

**Neleri ölçün (tabloya yazın):**

| Ölçüm | Nasıl |
|---|---|
| Talep → fiyatlı teklif süresi (saat / iş günü) | Talep zamanı ile gönderim zamanı (projede zaman damgası) |
| Elle yapılan düzeltme sayısı | Yapay zekânın okuduğu alanlarda ekibin değiştirdiği alanlar (ve neden) |
| Hata ve kesinti | Sistem hatası, yanlış hesap, açılmayan sayfa; saat ve ekran görüntüsüyle |
| Tutarsızlık | Teklif ↔ sözleşme ↔ program ↔ kâr-zarar arasında fark çıktı mı |
| Onay yükü | Karar kutusunda bekleyen kart sayısı ve ortalama bekleme |
| Yapay zekâ maliyeti | Anthropic konsolunda haftalık kullanım |
| Memnuniyet | 1–5 puan + serbest yorum (haftada bir) |

**Geri bildirim:** tek bir paylaşılan tablo (tarih, kim, ekran, ne oldu, ne bekliyordu, önem 1–3, ekran görüntüsü).
Kritik hata (para, sözleşme, KVKK) aynı gün sysadmin'e telefonla bildirilir.

**Geri dönüş planı (rollback):**

1. Sorun yeni sürümdeyse: `git log --oneline -5`; önceki iyi sürüme `git checkout <iyi-sürüm>` + bölüm 6.5 komutları.
   (Migration'lar yalnız ileri gider; veri şeması değiştiyse kod geri alınmaz, **yedekten geri yükleme** gerekir.)
2. Veri bozulduysa: uygulamayı durdurun (`docker compose stop api worker web`), son sağlam yedeği **yanına** geri yükleyin (bölüm 6.2), doğrulayın, `DATABASE_URL`'i yeni veritabanına çevirin.
3. Pilot tamamen durdurulursa: ekip eski yöntemine (Excel / e-posta) döner; bu pilot süresince eski yöntem **paralel** sürdürülmelidir.
   Sistemdeki veriler silinmez, salt okunur saklanır.
4. Hedef: veri kaybı en çok 24 saat (günlük yedek). `docs/07` hedefi RPO 15 dk için WAL arşivi gerekir; pilotta kurulu değil [EKSİK].

---

## 8. Yayına çıkmadan güvenlik kontrol listesi

- [ ] `.env` dosyası `chmod 600`, yalnız `deploy` kullanıcısında; depoya girmedi (`git status` temiz)
- [ ] Tüm sırlar `openssl rand -base64 48` ile üretildi; `change-me` ve `mice_app` varsayılanı kalmadı
- [ ] `NODE_ENV=production`; `docker compose exec api printenv NODE_ENV` çıktısı `production`
- [ ] `ALLOW_DEV_BIOMETRIC` **boş** (`1` ise sahte onay mümkün olur). Kontrol: `docker compose exec api printenv ALLOW_DEV_BIOMETRIC` boş dönmeli
- [ ] Demo seed çalıştırılmadı; `demo1234` ile giriş **başarısız** (deneyin)
- [ ] `ufw status`: yalnız 22, 80, 443. `ss -tlnp`: 5432 ve 3001 dışarıya dinlemiyor; 8080 yalnız `127.0.0.1`
- [ ] SSH: şifreyle giriş kapalı, root girişi kapalı, `fail2ban` açık
- [ ] HTTPS çalışıyor, HSTS açık; `http://` adresi `https://`'e yönleniyor
- [ ] Şifre politikası: en az 10 karakter (kodda), ilk yönetici şifresi değiştirildi. **Şifreyle girişi kapatma ayarı** (`passwordLoginEnabled`, yalnız SSO) kurallardan yönetilir; yönetici her zaman şifreyle girebilir. Pilotta açık bırakmak makul
- [ ] SSO kullanılacaksa: Google "Internal" / Entra uygulaması, yönlendirme adresi `https://app.worldmiceclub.com/api/mail/oauth/<google|microsoft>/callback` ve SSO adresleri kayıtlı; `OAUTH_*` değişkenleri ve (bölüm 9, madde 4) compose'a geçirme çözüldü
- [ ] Her yönetici ve imzalamaya yetkili kişide Face ID / cihaz anahtarı kayıtlı; kayıp telefon için "oturumları kapat" (`revoke-sessions`) yönetici işlemi biliniyor
- [ ] Yedekler **GPG ile şifreli**, sunucu dışına kopyalanıyor; geri yükleme testi yapıldı; GPG özel anahtarı ve `GUEST_DATA_KEY` / `OUTBOX_DATA_KEY` yedeği güvenli yerde
- [ ] AI: `ANTHROPIC_API_KEY` yalnız `.env`'de; `AI_ALLOW_BINARY_DOCS=false` kararı verildi (PDF / görseller modele gitsin mi? KVKK [Ürün kararı]). Misafir verisi modele gönderilmez (kodda)
- [ ] E-posta: SPF, DKIM, DMARC kayıtları yayında; test iletisi spam'e düşmüyor
- [ ] KVKK: aydınlatma metni ve açık rıza metni avukatça onaylı; link: `https://worldmiceclub.com/<AYDINLATMA-METNI-LINKI>` (yer tutucu, yayından önce doldurulacak); yurt dışı aktarım (AI sağlayıcı, AB barındırma, e-posta) için dayanak [Doğrulanmalı]. **Uygulamada bu linkin gösterileceği bir ayar yoksa** bölüm 9, madde 6
- [ ] Otomatik güvenlik güncellemeleri açık; `docker compose` imajları ayda bir yeniden derleniyor
- [ ] İzleme: `/api/ready` için dış çalışma süresi izleme kurulu

---

## 9. Eksikler / doğrulanacaklar

Rehberi hazırlarken depoda bulunamayan veya teyit gerektiren noktalar. Öncelik: **K** = pilottan önce, **O** = pilot sırasında, **D** = sonra.

| # | Öncelik | Eksik / doğrulanacak | Etki ve öneri |
|---|---|---|---|
| 1 | **K** | **Üretim kiracı + ilk yönetici açılış komutu yok.** Kiracı yalnız demo `seed` ile açılıyor (demo kullanıcılar, şifre `demo1234`, demo tedarikçiler / müşteriler); `seed --reset` şemayı siler | Gerçek acenta açılamıyor. `npm run bootstrap-tenant -- --name --slug --email` gibi bir komut: kiracı, `DEFAULT_RULES`, ilk yönetici (rastgele tek kullanımlık şifre), demo verisi yok. `docker/api-entrypoint.sh`'a `bootstrap` alt komutu |
| 2 | **K** | **Kullanıcı ekleme / davet yok** (`POST /api/users` yok; yalnız `GET`, `PATCH`, `revoke-sessions`) | Yönetici ekibi arayüzden ekleyemez. Davet bağlantılı kullanıcı ekleme gerekli |
| 3 | **K** | Compose, `.env.example`'daki birçok değişkeni konteynere **geçirmiyor**: `MAIL_TOKEN_KEY`, `OAUTH_*`, `SSO_*`, `MAIL_OAUTH_REDIRECT_BASE`, `INBOUND_*`, `WHATSAPP_*`, `SMS_*`, `CRITICAL_FALLBACK`, `IMAP_*`, `WEB_PUSH_*`, `NATIVE_PUSH_*`, `AI_TIMEOUT_MS` ve benzerleri, `LOGIN_RATE_LIMIT`, `JWT_TTL`, `TZ` | Bu özellikler `.env`'e yazılsa bile Docker'da etkisiz kalır. Bir `docker-compose.override.yml` ile eklenebilir ama kalıcı çözüm `x-app-env` listesini genişletmek (veya `env_file: .env`) |
| 4 | **K** | **Saat dilimi (`TZ`)** compose'a verilmiyor, `.env.example`'da da yok. 08:30 / 18:00 özetleri ve 15:45 TCMB çekimi hangi saat dilimine göre çalışıyor, kodda teyit edilmeli | Yanlış saatte bildirim riski. `TZ=Europe/Istanbul` eklenmeli [Doğrulanmalı] |
| 5 | **K** | Yedek betiği Docker içindeki veritabanına doğrudan bağlanamıyor (`db` portu yayınlanmıyor); hazır cron sarmalayıcı yok. Rehberdeki Docker IP yöntemi elle ve kırılgan | `scripts/backup-cron.sh` veya `db` konteynerinde `pg_dump` çalıştıran bir mod (`docker compose exec -T db pg_dump …`) eklenmeli |
| 6 | O | Sunucu dışı yedek kopyası, **aylık yedek 12 ay saklama**, **WAL / PITR (RPO 15 dk)** için araç yok (`docs/07` §14 hedefi). Betik yalnız tek bir saklama süresi biliyor | Pilotta RPO ≈ 24 saat. Pilot sonrası WAL arşivi veya yönetilen PostgreSQL |
| 7 | O | **İzleme ve alarm altyapısı yok** (yalnız `/api/health`, `/api/ready`); disk, yedek hatası, worker durması alarmı yok. Worker için sağlık kontrolü kapalı (`healthcheck: disable`) | Dış çalışma süresi izleme + yedek betiği hata çıkışında e-posta |
| 8 | O | `.env.example` varsayılanı `AI_PROVIDER=mock`; kopyalanıp unutulursa sistem anahtara rağmen sessizce sahte yapay zekâya düşer | `.env` içinde `AI_PROVIDER=claude` yazın; ilk talepte sonucun gerçek model çıktısı olduğunu doğrulayın. İstenirse açılışta uyarı logu eklenmeli |
| 9 | O | KVKK aydınlatma metni linkinin uygulamada (rooming formu, müşteri sayfaları) gösterileceği **ayar / ortam değişkeni bulunamadı** | Metin ve link avukatla belirlenir; gerekirse bir kural / ayar eklenmeli |
| 10 | O | `npm run vapid:generate` ve `fx:tcmb` betikleri API imajında `npm` ile çalışıyor mu (imajda yalnız API çalışma dosyaları var) | Çalışmazsa betikleri `docker compose run --rm api <komut>` biçiminde sarmak gerekir |
| 11 | O | OAuth e-posta (Gmail / Graph), WhatsApp Cloud API ve SMS **canlı hesapla denenmedi** (`.env.example` notları) | Pilotta SMTP kullanın; diğerleri ayrı bir kabul testi ister [Doğrulanmalı] |
| 12 | D | Sunucu boyutu (CPU / RAM / disk) ölçüme dayanmıyor; sağlayıcı, bölge ve fiyat seçilmedi; AB / TR barındırma ve yurt dışı aktarım hukuki dayanağı | [Doğrulanmalı] — avukat (S-05, D-04) |
| 13 | D | Tek sunucu = tek hata noktası; RTO ≤ 4 saat hedefi için ikinci sunucuda hazır kurulum betiği yok | Rehber bu belge + yedekten kurulum olarak kullanılabilir; kurtarma tatbikatı yapılmalı |
| 14 | D | Apple Team ID ve Play SHA-256 parmak izi gerçek değil (yer tutucu); mağaza uygulaması pilot dışı | `docs/13` |
| 15 | D | Docker log döndürme ayarı, imaj güncelleme politikası (taban imaj yamaları) ve sırların düzenli döndürülmesi tanımlı değil | Sysadmin runbook'una eklenmeli |
