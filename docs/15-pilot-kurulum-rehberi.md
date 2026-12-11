# 15 — Pilot kurulum rehberi (World MICE Club)

Bu rehber, tek bir acentada **2 haftalık pilot** için uygulamayı bir sunucuya kurmayı anlatır. İki okuyucu içindir:
**ürün sahibi** (kararları verir, hesapları açar) ve **sistem yöneticisi** (komutları çalıştırır).
Adresler: uygulama `https://app.worldmiceclub.com`; `worldmiceclub.com` tanıtım sitesidir (bu rehberin konusu değil).

Etiketler: **[Ürün kararı]** sahibin kararı, **[Doğrulanmalı]** uzman / sağlayıcı ile teyit edilmeli, **[EKSİK]** depoda yok (bölüm 9).

> Önemli: Bu rehber depoda **bugün olanı** anlatır. Pilot öncesi engeller (bölüm 9, K maddeleri) kapatıldı: gerçek acenta +
> ilk yönetici açılış komutu (`bootstrap`, bölüm 5.3), kullanıcı daveti (bölüm 5.4), tüm `.env` değişkenlerinin konteynere
> geçmesi + `TZ`, Docker içinden yedek (`scripts/backup-docker.sh`, bölüm 6.2), KVKK aydınlatma metni linki ve worker sağlık kontrolü.
> Pilot sırası maddeleri de kapandı: sürekli WAL arşivi + zamana geri dönüş (pgBackRest, RPO ≤ 5 dk, bölüm 6.2.1) ve disk / yedek /
> WAL / sertifika alarmları (`scripts/health-check.sh`, bölüm 6.4). Bunların **Docker'lı sunucuda** ilk denemesi kurulum günü
> yapılır (bölüm 6.2.4 kontrol listesi).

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
| 9 | KVKK aydınlatma metni | Sahip + avukat | Metin hazır olmalı; linki yönetici **Kurallar → Kapsam, takvim ve giriş → KVKK aydınlatma metni linki** alanına girer (bölüm 5.4). |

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
| `AI_PROVIDER` | `claude` (`.env.example` varsayılanı artık `claude`; `mock` yalnız geliştirme / test. Üretimde `mock` veya boş anahtar → API açılışta `WARNING` logu yazar: `docker compose logs api \| grep WARNING`) |
| `TZ` | `Europe/Istanbul` (`.env.example`'da var; compose api / worker / bootstrap'a geçirir. Zamanlanmış işler zaten acenta kuralındaki saat dilimiyle — `businessHours.timezone` — hesaplanır, bkz. bölüm 6.1) |

**Sistem ayarları (varsayılan iyi, gözden geçirin):**

| Değişken | Öneri |
|---|---|
| `LOG_LEVEL` | `info` |
| `JWT_TTL` | `8h` (compose varsayılanı da `8h`; eski ad `JWT_EXPIRES_IN` hâlâ okunur) |
| `WORKER_INTERVAL_MS` | `300000` |
| `LOGIN_RATE_LIMIT`, `PUBLIC_RATE_LIMIT` | `20`, `60` |
| `WEB_PORT` | `8080` (compose bunu varsayılan olarak yalnız `127.0.0.1`'e bağlar; `WEB_BIND`, bölüm 3.4) |
| `WORKER_STALE_SECONDS` | `900` (bu süre tur yoksa worker "sağlıksız"; bölüm 6.1 / 6.4) |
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
| `OAUTH_GOOGLE_*`, `OAUTH_MICROSOFT_*`, `SSO_*`, `MAIL_TOKEN_KEY`, `MAIL_OAUTH_REDIRECT_BASE` | Kişi başı Gmail / Outlook bağlama ve SSO. `MAIL_TOKEN_KEY`: `openssl rand -base64 48`. Compose `.env`'in **tamamını** (`env_file`) api ve worker'a geçirir |
| `MESSAGING_PROVIDER=whatsapp_cloud`, `WHATSAPP_*`, `SMS_*`, `CRITICAL_FALLBACK`, `IMAP_*`, `INBOUND_*` | WhatsApp / SMS / IMAP / gelen e-posta. Konteynere geçer (`env_file`). Canlı denenmedi |
| `INBOUND_EMAIL_SECRET`, `INBOUND_EMAIL_TENANT` | Gelen e-posta webhook'u. Acenta başına sır **yönetici arayüzünden / API'den** (`POST /api/inbound-channels`) üretilir; `.env` değeri yalnız yedek ve `INBOUND_EMAIL_TENANT` varsayılanı `demo`. Pilotta gelen yanıtları elle yapıştırmak yeterli. Üretmek gerekirse: `openssl rand -base64 48` |
| `RATE_LIMIT_REDIS_URL` | Yalnız birden çok API kopyasında. Pilotta boş |
| `APNS_*`, `FCM_*`, `NATIVE_PUSH_*` | Mağaza uygulaması (sonra, `docs/13`) |
| `BACKUP_*` | Bölüm 6.2 (`BACKUP_DIR`, `BACKUP_DAILY_DAYS`, `BACKUP_MONTHLY_MONTHS`, `BACKUP_GPG_RECIPIENT`, `BACKUP_OFFSITE_CMD`, `BACKUP_ON_FAILURE_CMD`) |

### 3.3 Tek dosyada kontrol

```bash
cd /opt/mice
docker compose config -q && echo "compose dosyası geçerli"
grep -E '^(JWT_SECRET|GUEST_DATA_KEY|APP_DB_PASSWORD|POSTGRES_PASSWORD)=' .env | sed 's/=.*/=***/'
```

Her satırda `***` görmelisiniz; `change-me` içeren değer kalmamalı.

### 3.4 Web portu yalnız yerel arayüzde

`docker-compose.yml` web portunu varsayılan olarak **yalnız `127.0.0.1`**'e bağlar (`${WEB_BIND:-127.0.0.1}:${WEB_PORT:-8080}`);
dışarıya Caddy / nginx (443) açılır. Override dosyası gerekmez. Kontrol: `ss -tlnp | grep 8080` → `127.0.0.1:8080`.
(TLS vekili olmadan yerelde denemek için `.env`'e `WEB_BIND=0.0.0.0`; üretimde **yapmayın**.)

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
scripts/pitr-backup.sh full                  # WAL arşivi deposunu açar + ilk temel yedek (bölüm 6.2.1)
scripts/health-check.sh --print              # tüm kontroller OK mi (bölüm 6.4)
```

`db` servisi artık depodaki `docker/db/Dockerfile` imajıdır (`postgres:16.16-alpine3.25` + pgBackRest 2.60.1); `--build` onu da
derler. Var olan bir kurulumda ilk `up -d --build` `db` konteynerini **bir kez yeniden başlatır** (`archive_mode` yalnız yeniden
başlatmayla açılır; birkaç saniyelik kesinti, veri volume'u aynen kalır) — bunu mesai dışında yapın ve hemen ardından
`scripts/pitr-backup.sh full` çalıştırın: depo açılmadan WAL arşivlenemez ve `health-check.sh` `wal_archive` için alarm verir.

`migrate` servisi ayrıca `mice_app` rolünün şifresini `APP_DB_PASSWORD` yapar. Elle yeniden çalıştırmak: `docker compose run --rm migrate`.

### 5.2 Demo verisini ASLA üretimde çalıştırmayın

> **Çalıştırmayın:** `docker compose run --rm api seed` ve özellikle `seed --reset`.
> `seed` herkesin bildiği şifreyle (`demo1234`) beş demo kullanıcı ve demo projeler kurar. `--reset` ise **tüm şemayı siler**.
> Gerçek veri varken `--reset` felakettir.

### 5.3 Gerçek acenta ve ilk yönetici (`bootstrap`)

Tek komut, **tek gerçek acenta** (kiracı) ve ilk yöneticiyi açar; demo verisi eklemez:

```bash
cd /opt/mice
docker compose run --rm bootstrap --agency "World MICE Club" --admin-email ayse@worldmiceclub.com \
  --admin-name "Ayşe Yılmaz" --base-currency EUR --iata no
# geliştirici makinesinde: npm run bootstrap -w apps/api -- --agency "…" --admin-email … --admin-name "…"
```

- `--base-currency` `EUR` / `TRY` (veya `TL`) / `USD` (varsayılan `EUR`; sonra Ayarlar'dan değiştirilebilir, yeni projelere uygulanır).
  `--iata yes|no` "IATA'nız var mı?" sorusunun yanıtı (verilmezse Kurallar'da "Henüz seçilmedi"). `--slug` kısa ad (varsayılan: addan).
- Kurallar yalnız **varsayılan değerlerle** (`DEFAULT_RULES`) açılır. PRD v0.5 §20.12: kontrol listesi, tedarikçi, müşteri, fiyat
  geçmişi ve kur tabloları **boş** başlar; başka acentadan hiçbir şey kopyalanmaz.
- Yöneticinin **şifresi yoktur**; komut ekrana **tek kullanımlık kurulum bağlantısı** yazar (`https://app…/davet/<anahtar>`, 72 saat).
  Bağlantıyı yöneticiye güvenli kanaldan iletin (telefonda okuyun / Signal). Yönetici bağlantıda şifresini belirler (en az 10
  karakter, harf + rakam), giriş yapar ve hemen **Face ID / cihaz anahtarı** ekler. Bağlantının yalnız SHA-256 özeti saklanır.
- Komut **tekrar çalıştırılırsa** aynı kısa adlı acenta olduğu için reddeder (çıkış kodu 2, hiçbir şey değişmez). Yarıda kesilen
  bir kurulum (acenta var, kullanıcı yok) aynı komutla tamamlanır. Bağlantının süresi dolduysa:
  `docker compose run --rm bootstrap --agency "World MICE Club" --admin-email ayse@… --admin-name "Ayşe Yılmaz" --reissue-link`
  (yönetici hesabı açılmışsa reddeder; şifre sıfırlama değildir).
- Veritabanı sahibi (owner) bağlantısı **yalnız acenta satırını** eklemek için kullanılır; kurallar, yönetici ve bağlantı uygulama
  rolüyle (`mice_app`, RLS) yazılır.

`docker compose run --rm api seed` (demo) **kullanmayın** (bölüm 5.2).

### 5.4 Açılıştan sonra yapılacaklar (yönetici ekranlarından)

Yönetici kurulum bağlantısını kullandıktan sonra sırayla:

1. **Şifre:** kurulum bağlantısında belirlendi (varsayılan şifre yoktur). Değiştirmek için Profil → şifre.
2. **Face ID / cihaz anahtarı:** kurulum bağlantısından sonra uygulama sorar; atlandıysa Profil → "Face ID / cihaz anahtarı ekle" (şifreyle yeniden doğrulama ister). Her yönetici ve her imzalamaya yetkili kişi
   kendi telefonunda ve bilgisayarında bunu yapar. Para, sözleşme ve müşteri teklifi onayları bunsuz çalışmaz.
   Telefonda: sayfayı **Safari / Chrome ile `https://app.worldmiceclub.com` adresinden** açın, ana ekrana ekleyin. WebAuthn için alan adı ile
   `WEBAUTHN_RP_ID` birebir aynı olmalı.
3. **Ana para birimi** (TL / EUR / USD): Ayarlar → ana para birimi (`POST /api/settings/base-currency`). Yeni projelere uygulanır; var olan projeler eski para biriminde kalır.
4. **Kurallar** (Yönetim → Kurallar): markup hedefi (%15 varsayılan), onay eşikleri, iş saatleri, opsiyon süreleri. **IATA sorusu** ("IATA'nız var mı?": bilinmiyor / yok / var) yanıtlanır.
   **KVKK aydınlatma metni linki** (Kapsam, takvim ve giriş bölümü): avukat onaylı metnin `https://` adresi. Rooming formu, müşteri
   teklif sayfası, tedarikçi portalı ve anket sayfasının altında görünür; boşsa "Aydınlatma metni talep üzerine iletilir" yazar.
5. **Resmi tatiller:** Kurallarda "Türkiye resmi tatillerini otomatik ekle" açık olsun; `GET /api/calendar/holidays?year=2027` ile (veya takvim ekranından) yılı kontrol edin. Acentaya özel kapalı günleri iş saatleri ayarına ekleyin. Dini bayram tarihleri her yıl [Doğrulanmalı].
6. **Kur:** TCMB günlük kuru worker ile gelir (bölüm 6.1). İlk gün elle kontrol edin: `docker compose run --rm api npm run fx:tcmb` [Doğrulanmalı: konteynerde npm betiği]; olmazsa Kurlar ekranından elle girin.
7. **Kullanıcıları davet et:** Yönetim → Kullanıcılar → **Kullanıcı davet et** (ad, e-posta, rol, yetki düzeyi) → "Davet et".
   Kişi **pasif** oluşturulur ("Davet bekliyor"); davet e-postası **sizin adresinizden** gider (tıklamanız insan onayıdır; otonom
   gönderim değildir). Bağlantı tek kullanımlık, 72 saat geçerli; ekranda bir kez gösterilir (e-posta ulaşmazsa güvenli kanaldan
   iletin). Kişi şifresini belirler **veya** aynı e-postayla Google / Microsoft girişi yaparak daveti kabul eder; sonra Face ID ekler.
   Süresi dolarsa aynı e-postayla yeniden davet edin (eski bağlantı geçersiz olur). Yalnız yönetici davet eder (`POST /api/users`);
   mali müşavir salt okur. Davet ve kabul denetim kaydına yazılır.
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

**Saatler:** 08:30 / 18:00 özetleri, 15:45 TCMB kuru (`fxAutoImportAfter`) ve 18:00 günlük özet taslağı **acenta kuralındaki saat
dilimine** (`businessHours.timezone`, varsayılan `Europe/Istanbul`) göre `Intl` ile hesaplanır; süreç / sunucu saat dilimine bağlı
değildir (kodda doğrulandı; günlük özetin "bugün" sınırı da acenta saatine göre). `TZ=Europe/Istanbul` yine de loglar için ayarlıdır.

**Sağlık:** worker her turun başında ve sonunda `/tmp/worker-heartbeat` dosyasını yeniler; compose sağlık kontrolü
(`api-entrypoint worker-health`) `WORKER_STALE_SECONDS` (900 sn) içinde tur yoksa konteyneri `unhealthy` gösterir:
`docker compose ps worker`. Ayrıca her acenta turu veritabanına kalp atışı yazar; API `GET /api/health/worker` (eskiyse 503)
ve `/api/ready` içindeki `worker` alanıyla bildirir (bölüm 6.4).

### 6.2 Yedekleme

Hedef (`docs/07` §14): günlük yedek, 35 gün; aylık yedek 12 ay; **farklı sağlayıcıya** kopya; şifreli.
Docker kurulumunda **tek komut**: `scripts/backup-docker.sh`. `pg_dump` **`db` konteynerinin içinde** çalışır (`docker compose exec -T db`),
veritabanı portu açılmaz, host'a `postgresql-client` gerekmez. Adımlar: döküm → `gzip` → (isteğe bağlı) GPG → SHA-256 → içerik
kontrolü (`projects` tablosu arşivde mi) → saklama (günlük `BACKUP_DAILY_DAYS`=35 gün + her ayın **ilk** yedeği
`BACKUP_MONTHLY_MONTHS`=12 ay) → (isteğe bağlı) sunucu dışı kopya. Hata olursa çıkış kodu ≠ 0 ve `BACKUP_ON_FAILURE_CMD` çalışır.

```bash
sudo apt -y install gnupg
sudo mkdir -p /var/backups/mice && sudo chown deploy:deploy /var/backups/mice
gpg --import yedek-acik-anahtar.asc            # sunucuda yalnız AÇIK anahtar; gizli anahtar sunucu dışında
```

`.env`'e (değerlerde `$` kullanmayın):

```bash
BACKUP_DIR=/var/backups/mice
BACKUP_DAILY_DAYS=35
BACKUP_MONTHLY_MONTHS=12
BACKUP_GPG_RECIPIENT=yedek@worldmiceclub.com
# isteğe bağlı sunucu dışı kopya (bucket'ta sürümleme + silme koruması açık olsun):
BACKUP_OFFSITE_CMD=rclone copy /var/backups/mice remote:mice-yedek --include mice-*
# isteğe bağlı hata alarmı:
BACKUP_ON_FAILURE_CMD=curl -fsS -m 10 https://hc-ping.example/<id>/fail
```

Deneme ve cron:

```bash
cd /opt/mice && scripts/backup-docker.sh --dry-run      # ne yapacağını yazar
cd /opt/mice && scripts/backup-docker.sh                # ilk gerçek yedek
ls -l /var/backups/mice                                 # mice-<UTC zaman>.dump.gz.gpg + .sha256
crontab -e
15 2 * * * cd /opt/mice && scripts/backup-docker.sh >> /var/log/mice-backup.log 2>&1
```

Saklamanın neyi sileceğini önceden görmek: `scripts/backup-docker.sh --list-expired`. Docker'sız kurulumda (yönetilen PostgreSQL)
eski `scripts/backup.sh` kullanılabilir.

**Aylık geri yükleme testi** (docs/07 üç ayda bir istiyor; pilotta **aylık** yapın, süreyi not edin). GPG gizli anahtarı testin
yapıldığı makinede olmalı:

```bash
cd /opt/mice
scripts/restore-docker.sh /var/backups/mice/mice-<TARİH>.dump.gz.gpg mice_restore   # canlı 'mice' hedefini reddeder
set -a; . ./.env; set +a
docker compose run --rm -e MIGRATION_DATABASE_URL="postgres://postgres:${POSTGRES_PASSWORD}@db:5432/mice_restore" migrate
docker compose exec db psql -U postgres -d mice_restore -c "SELECT count(*) FROM projects"
docker compose exec db psql -U postgres -c "DROP DATABASE mice_restore"
```

Sonuç (süre, sayım) bir deftere yazılır. **Canlı veritabanının üzerine geri yüklemeyin.** Yedekler şifreli misafir kişisel verisi içerir:
yalnız gerekli kişiler erişsin; saklama süresi dolunca silinsin. GPG özel anahtarının kaybı yedeklerin kaybıdır.

#### 6.2.1 Sürekli WAL arşivi ve zamana geri dönüş (PITR, pgBackRest)

Günlük döküm en kötü durumda **24 saatlik** veri kaybı demektir. Bunu kapatmak için `db` konteynerinde **pgBackRest** çalışır:
PostgreSQL her WAL dosyasını (değişiklik günlüğü) yazıldığı anda depoya gönderir; haftalık **temel yedek** + o andan sonraki WAL ile
veritabanı geçmişteki **herhangi bir saniyeye** geri kurulabilir.

**Neden pgBackRest (WAL-G değil):** tek yapılandırmayla **iki depo aynı anda** (yerel disk + isteğe bağlı S3 uyumlu sunucu dışı
kopya; WAL-G tek depo), depoya özel **istemci tarafı şifreleme** (AES-256, S3 kopyası için zorunlu tuttuk), **zamana dayalı
saklama** (`repo-retention-full-type=time`), **eşzamansız arşiv + kuyruk sınırı** (S3 erişilemezse veritabanı diski dolmaz),
yerleşik `check` (arşivin çalıştığını kanıtlar) ve `verify` (depo sağlama toplamları) komutları; Alpine'in imzalı paketi olarak
dağıtılıyor. Bakım yükü: haftada bir cron satırı; geri kalanını PostgreSQL ve pgBackRest kendisi yapar.

| Konu | Ayar |
|---|---|
| İmaj | `docker/db/Dockerfile`: `postgres:16.16-alpine3.25` (eski `postgres:16-alpine` ile aynı ana sürüm ve Alpine hattı; var olan `pgdata` aynen açılır) + Alpine 3.25 `pgbackrest-2.60.1` paketinden yalnız ikili dosya. Sürümler Dockerfile'da sabit; bilinçli olarak artırılır |
| Arşiv | `PITR_ENABLED=1` (varsayılan) → giriş betiği `wal_level=replica`, `archive_mode=on`, `archive_command='pgbackrest --stanza=mice archive-push %p'`, `archive_timeout=PITR_ARCHIVE_TIMEOUT` (300 sn) ekler |
| **RPO** | Yazma olan her 5 dakikada en az bir WAL dosyası arşivlenir → kayıp en çok **≈ 5 dk** (+ birkaç saniyelik gönderim). `docs/07` hedefi 15 dk |
| Temel yedek | Haftalık tam yedek (`scripts/pitr-backup.sh full`, pazar 03:20). Her çalıştırma önce `stanza-create` (ilk seferde depoyu açar, sonra işlemsiz) ve `check` yapar |
| Saklama | `PITR_RETENTION_DAYS=35`: 35 gün geriye **saniye hassasiyetinde** dönülebilir; daha eski tam yedekler ve WAL'ları pgBackRest kendisi siler. Mantıksal dökümlerin politikası **değişmedi** (35 gün günlük + 12 ay aylık, `backup-docker.sh`); 35 günden eski bir ana dönmek aylık dökümle olur |
| Yerel depo | `PITR_REPO` boşsa `pgbackrest` adlı Docker volume; `PITR_REPO=/var/backups/mice-pitr` (tercihen **ayrı disk**) bir host dizini kullanır. Aynı disk = sunucu kaybına karşı koruma değil, yalnız hatalı işlem / bozulmaya karşı |
| Sunucu dışı depo (isteğe bağlı) | `PITR_S3_BUCKET` + `PITR_S3_ENDPOINT` + `PITR_S3_KEY` / `PITR_S3_KEY_SECRET` + **`PITR_S3_CIPHER_PASS`** doluysa ikinci depo (repo2) olarak her WAL ve yedek oraya da şifreli gider. Anahtarlar **yalnız `.env`'de**; konteyner açılışında `/etc/pgbackrest/pgbackrest.conf` (0600) dosyasına yazılır, depoya / imaja girmez. Şifre parolası kaybolursa S3 kopyası okunamaz: GPG anahtarı gibi sunucu dışında saklayın |
| S3 kesintisi | Arşiv eşzamansız; bir depo erişilemezse WAL `PITR_ARCHIVE_QUEUE_MAX` (4 GiB) dolana kadar kuyrukta bekler, sonra **atılır** (uyarı logu, PITR'da boşluk, veritabanı çalışmaya devam eder). `health-check.sh` arşiv hatasını 5 dk içinde bildirir |
| Disk | Boşta beklenen ek yük küçüktür (zaman aşımıyla kapanan WAL dosyaları `zst` ile çok iyi sıkışır); yoğun yazmada WAL hacmi kadar. Bölüm 6.4 disk alarmı depo diskini de izler |

`.env` (değerlerde `$` kullanmayın):

```bash
PITR_ENABLED=1
PITR_ARCHIVE_TIMEOUT=300
PITR_RETENTION_DAYS=35
PITR_REPO=/var/backups/mice-pitr          # boş = Docker volume 'pgbackrest'
# isteğe bağlı sunucu dışı kopya (farklı sağlayıcı; bucket'ta sürümleme açık olsun)
PITR_S3_BUCKET=mice-wal
PITR_S3_ENDPOINT=s3.eu-central-1.amazonaws.com
PITR_S3_REGION=eu-central-1
PITR_S3_KEY=…
PITR_S3_KEY_SECRET=…
PITR_S3_CIPHER_PASS=…                     # openssl rand -base64 48 — sunucu dışında da saklayın
```

```bash
sudo mkdir -p /var/backups/mice-pitr               # PITR_REPO host dizini ise (sahibini konteyner ayarlar)
docker compose up -d --build                       # db yeni imajla yeniden başlar (archive_mode=on)
scripts/pitr-backup.sh full                        # depo + ilk tam yedek
scripts/pitr-backup.sh --info                      # yedekler, WAL aralığı, depolar
docker compose exec db psql -U postgres -c "SELECT archived_count, failed_count, last_archived_time FROM pg_stat_archiver"
```

**Cron (deploy kullanıcısı, `crontab -e`)** — mevcut gecelik döküm satırı aynen kalır:

```cron
15 2 * * *   cd /opt/mice && scripts/backup-docker.sh >> /var/log/mice-backup.log 2>&1
20 3 * * 0   cd /opt/mice && scripts/pitr-backup.sh full >> /var/log/mice-pitr.log 2>&1
40 4 * * 1   cd /opt/mice && scripts/backup-verify.sh >> /var/log/mice-backup-verify.log 2>&1
*/5 * * * *  cd /opt/mice && scripts/health-check.sh >> /var/log/mice-health.log 2>&1
```

(`/var/log/mice-*.log` dosyalarını deploy kullanıcısı yazabilmeli: `sudo touch /var/log/mice-{backup,pitr,backup-verify,health}.log && sudo chown deploy /var/log/mice-*.log`.)
`pitr-backup.sh` ve `backup-verify.sh` hata olursa `BACKUP_ON_FAILURE_CMD`'yi çalıştırır; ayrıca `health-check.sh` eski yedeği yakalar.

#### 6.2.2 Zamana geri dönüş (restore tatbikatı ve gerçek kurtarma)

`scripts/pitr-restore.sh` geri yüklemeyi **canlı veritabanının yanına**, ayrı bir konteynere (`pitr` servisi, profil `pitr`) ve
**yeni bir volume'a** yapar; canlı `db` çalışmaya devam eder. Canlı `pgdata` / depo volume'unu hedef olarak, var olan bir volume'u,
çalışan bir `pitr` konteynerini ve saat dilimi belirtilmemiş zamanı **reddeder**. Geri yüklenen kopya `archive_mode=off` ile açılır
(depoya yazmaz, depo salt okunur bağlıdır), dışarıya port açmaz.

**Tatbikat (ayda bir, aylık döküm testinin yanında; süreyi deftere yazın):**

```bash
cd /opt/mice
scripts/pitr-restore.sh '2026-12-11 14:30:00+03' --volume mice_pitr_drill   # zaman: +03 (İstanbul) veya Z (UTC) ZORUNLU
#   → geri yükleme + kurtarma + terfi; tablo sayıları "restored / live" ve audit_log'un en yeni kaydı yazılır
docker compose --profile pitr exec pitr psql -U postgres -d mice -c "SELECT max(at) FROM audit_log"   # hedef ana yakın mı
scripts/pitr-restore.sh latest --volume mice_pitr_drill2 --repo 2           # (S3 varsa) sunucu dışı kopyadan, en son hal
scripts/pitr-restore.sh --cleanup --volume mice_pitr_drill                  # konteyneri durdur + volume'u sil
```

**Gerçek kurtarma** (ör. 14:32'de yanlış toplu işlem; 14:30'a dönülecek):

1. `docker compose stop api worker` — yeni yazma olmasın (web "bakım" gösterir).
2. `scripts/pitr-restore.sh '2026-12-11 14:30:00+03'` → sayıları ve `audit_log`'un en yeni kaydını kontrol edin.
3. `scripts/pitr-restore.sh --export mice_pitr` → geri yüklenen veri canlı kümede **yeni** `mice_pitr` veritabanına kopyalanır
   (canlı `mice`'ı ve dolu hedefi reddeder). Ardından `docker compose run --rm -e MIGRATION_DATABASE_URL="postgres://postgres:${POSTGRES_PASSWORD}@db:5432/mice_pitr" migrate`.
4. Karar verildiyse adlar değiştirilir (hiçbir şey silinmez, eski veri `mice_hatali_<tarih>` olarak kalır):
   `docker compose exec db psql -U postgres -c "ALTER DATABASE mice RENAME TO mice_hatali_20261211" -c "ALTER DATABASE mice_pitr RENAME TO mice"`
5. `docker compose --profile worker up -d`, `/api/ready` 200, örnek kayıtlar; `scripts/pitr-backup.sh full` (yeni temel yedek);
   `scripts/pitr-restore.sh --cleanup`.

Sunucunun tamamen kaybında: yeni sunucuda aynı `.env` (S3 değişkenleri + `PITR_S3_CIPHER_PASS`) ile `PITR_ENABLED=0` başlatın,
`scripts/pitr-restore.sh latest --repo 2` + `--export` + 4. adım; sonra yeni küme için **yeni** `PITR_S3_PATH` (ör. `/mice-2027`)
ile `PITR_ENABLED=1` + `scripts/pitr-backup.sh full`. Bu akış ikinci sunucuda tatbik edilmedi [Doğrulanmalı] (bölüm 9 madde 13).

#### 6.2.3 Haftalık otomatik yedek doğrulaması

`scripts/backup-verify.sh` (pazartesi 04:40, cron yukarıda) canlı veriye dokunmadan şunları yapar:

1. **Mantıksal döküm:** en yeni `mice-*.dump.gz[.gpg]` için SHA-256 kontrolü. Dosya şifresizse veya GPG **özel** anahtarı bu
   makinedeyse → `restore-docker.sh` ile geçici `mice_verify` veritabanına geri yükler, sayar, siler. Önerilen düzende özel anahtar
   sunucuda **yoktur**: o zaman yalnız sağlama toplamı doğrulanır, tam geri yükleme aylık elle yapılan testtir (bölüm 6.2).
2. **PITR:** `pgbackrest verify` (depo bütünlüğü) → `pitr-restore.sh latest` ile geçici `mice_pitr_verify` volume'una en son hal →
   sayım → temizlik.
3. **Sağlık kuralları:** `tenants`, `users`, `projects`, `audit_log`, `schema_migrations` tabloları var; en az bir acenta ve
   migration; hiçbir tabloda geri yüklenen satır sayısı canlıdan **fazla değil** (kayıtlar silinmediği için — değişmez kural 3 —
   yedek ancak daha az satır içerebilir; fazlası yanlış veritabanı demektir).

Başarıda `$BACKUP_DIR/.verify-last-ok` yazılır; `health-check.sh` bu dosya 8 günden eskiyse uyarır. Hata: çıkış kodu ≠ 0 +
`BACKUP_ON_FAILURE_CMD`. Geçici kopya için sunucuda veritabanı boyutu kadar boş disk gerekir.

#### 6.2.4 Ne burada doğrulandı, ne kurulum günü sunucuda doğrulanmalı

Geliştirme ortamında Docker daemon yok. **Burada doğrulandı** (`scripts/test/pitr-local.sh`, vitest `pitr-local.test.ts` ve
`ops-monitoring.test.ts`): gerçek pgBackRest (Ubuntu paketi 2.50) + yerel PostgreSQL 16 geçici kümeleri üzerinde, **imajın gerçek
giriş betiği ve yapılandırma üreticisiyle** ve yalnız `docker compose` taklit edilerek: arşiv ayarlarının uygulanması, gerçek
migration'larla veritabanı, `pitr-backup.sh full` (stanza-create + check + tam yedek), iki parti veri arasındaki bir saniyeye
`pitr-restore.sh` ile geri dönüş (yalnız ilk parti geldi; kopya `archive_mode=off`; canlı değişmedi), `--export`, `--cleanup`,
reddetme durumları, `backup-docker.sh` + `backup-verify.sh` (mantıksal geri yükleme + PITR en son hal + sayım), `health-check.sh`'in
arşiv bozulunca `wal_archive` CRIT verip düzelince OK'a dönmesi; `docker compose config -q` örnek `.env` ile (S3'lü ve S3'süz).
S3 deposu burada **denenmedi** (yalnız yapılandırma üretimi test edildi).

**Kurulum günü kontrol listesi (sunucuda, sırayla; sonucu deftere yazın):**

- [ ] `docker compose build db` başarılı; `docker compose run --rm --no-deps db pgbackrest version` → `pgBackRest 2.60.1`
- [ ] `docker compose up -d` sonrası `docker compose exec db psql -U postgres -c "SHOW archive_mode"` → `on`; `SHOW archive_timeout` → `5min`
- [ ] `scripts/pitr-backup.sh full` başarılı; `scripts/pitr-backup.sh --info` → `status: ok`, tam yedek var
- [ ] (S3 kullanılıyorsa) `--info` çıktısında `repo2` ve `cipher: aes-256-cbc`; bucket'ta dosyalar şifreli (okunamaz) görünüyor
- [ ] `pg_stat_archiver`: `failed_count` artmıyor, `last_archived_time` son 5–10 dk içinde (birkaç kayıt girildikten sonra)
- [ ] Tatbikat: `scripts/pitr-restore.sh '<5 dk önce>+03' --volume mice_pitr_drill` → sayılar ve `max(at)` beklenen; süre not edildi; `--cleanup`
- [ ] `scripts/backup-verify.sh` başarılı; `$BACKUP_DIR/.verify-last-ok` oluştu
- [ ] `scripts/health-check.sh --print` → tüm satırlar OK (TLS dahil); ardından `ALERT_CMD` testi (bölüm 6.4) — yönetici bildirimi aldı
- [ ] Dört cron satırı `crontab -l` içinde; ertesi gün log dosyaları dolu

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
| `GET /api/ready` | Hazırlık: DB yanıtlıyor + migration'lar tam; değilse 503. `worker` alanı bilgi verir (hazırlığı etkilemez) |
| `GET /api/health/worker` | Worker son turu `WORKER_STALE_SECONDS` içinde mi; değilse **503** (dış izleme için) |

**Sunucu içi izleme ve alarm: `scripts/health-check.sh`** (cron, 5 dakikada bir — satır bölüm 6.2.1). Ek servis / ajan yok;
`curl`, `df`, `openssl` ve `docker compose exec` kullanır. Kontroller:

| Ad | Ne bakar | Seviye |
|---|---|---|
| `api_ready` | `GET http://127.0.0.1:8080/api/ready` (`HEALTH_BASE_URL`) 200 mü | değilse CRIT |
| `worker` | `GET /api/health/worker` (503 = son tur `WORKER_STALE_SECONDS` içinde yok). Worker profili yoksa `HEALTH_CHECK_WORKER=0` | CRIT |
| `disk_pgdata` | veritabanı volume'unun boş yüzdesi (`db` konteynerinde `df`) | `< HEALTH_DISK_WARN_PCT` (20) WARN, `< HEALTH_DISK_CRIT_PCT` (10) CRIT |
| `disk:<yol>` | `HEALTH_DISK_PATHS` (varsayılan `/`, `/var/lib/docker`, `BACKUP_DIR`) içindeki her var olan yol | aynı eşikler |
| `backup_age` | en yeni mantıksal döküm `HEALTH_BACKUP_MAX_AGE_HOURS` (26) saatten eski / hiç yok | CRIT |
| `wal_archive` | `pg_stat_archiver`: son deneme başarısız; `pg_wal/archive_status` içinde `HEALTH_WAL_MAX_LAG_MIN` (15) dakikadan uzun bekleyen WAL; `archive_mode` kapalı | CRIT |
| `pitr_backup` | en yeni pgBackRest temel yedeği `HEALTH_PITR_MAX_AGE_DAYS` (8) günden eski / hiç yok | CRIT |
| `backup_verify` | son başarılı `backup-verify.sh` `HEALTH_VERIFY_MAX_AGE_DAYS` (8) günden eski (`0` = kapalı) | WARN |
| `tls` | `PUBLIC_BASE_URL` https ise (veya `HEALTH_TLS_HOST`) sertifikanın bitişi: `< 14` gün WARN, `< 7` gün CRIT; erişilemezse SKIP | WARN / CRIT |

Elle bakmak: `scripts/health-check.sh --print` (alarm göndermez). Çıkış kodu 0 / 1 (WARN) / 2 (CRIT).

**Alarm tekrarını önleme:** durum dosyası (`HEALTH_STATE_FILE`, varsayılan `~/.local/state/mice/health.state`) son gönderilen
"başarısız kontroller kümesini" (ad + seviye) tutar. Küme değişirse (yeni sorun, WARN→CRIT, düzelme) hemen bildirim; aynı sorun
sürerse **yalnız günde bir hatırlatma** (`HEALTH_REMIND_HOURS=24`); her şey düzelince bir "resolved" iletisi. Yalnız mesaj metni
değişirse (disk %18 → %17) yeni ileti gitmez. `ALERT_CMD` başarısız olursa durum ilerlemez, sonraki turda yeniden denenir.

**Bildirim kanalı (`ALERT_CMD`, `BACKUP_ON_FAILURE_CMD` ile aynı düzen):** komut `ALERT_LEVEL`, `ALERT_KIND`
(`alert` / `reminder` / `resolved`), `ALERT_SUBJECT`, `ALERT_BODY` ortam değişkenleriyle ve gövde stdin'de çalışır. Hazır
gönderici `scripts/alert-send.sh` (sırlar curl'e komut satırından değil stdin'den verilir):

```bash
# .env — ÜRÜN SAHİBİ KARARI (OPS-1, 11.12.2026): e-posta + WhatsApp, ikisi de denenir
ALERT_CMD="scripts/alert-send.sh mail,whatsapp"
ALERT_MAIL_TO=yonetici@worldmiceclub.com
ALERT_WHATSAPP_TO=+90XXXXXXXXXX               # yöneticinin kendi numarası; WHATSAPP_PHONE_NUMBER_ID/TOKEN + critical_alert şablonu
# diğer seçenekler (değerlerde '$' kullanmayın)
ALERT_CMD=scripts/alert-send.sh mail          # API'nin SMTP_* ayarlarıyla; alıcı ALERT_MAIL_TO
ALERT_MAIL_TO=sysadmin@worldmiceclub.com,yonetici@worldmiceclub.com
ALERT_CMD=scripts/alert-send.sh ntfy          # telefona anlık bildirim (ntfy uygulaması)
ALERT_NTFY_URL=https://ntfy.sh/<tahmin-edilemez-konu>
ALERT_CMD=scripts/alert-send.sh telegram      # ALERT_TELEGRAM_BOT_TOKEN + ALERT_TELEGRAM_CHAT_ID (yöneticinin sohbeti)
ALERT_CMD=scripts/alert-send.sh slack         # ALERT_SLACK_WEBHOOK_URL (acentanın kendi kanalı)
ALERT_CMD=scripts/alert-send.sh webhook       # ALERT_WEBHOOK_URL: JSON {level,kind,subject,body,host}
# deneme:  scripts/alert-send.sh mail    (konu "[MICE] test alert")
```

> **Yalnız operasyon alarmı.** Bu ileti yalnız **acentanın kendi** sistem yöneticisine / operatörüne gider (`ALERT_MAIL_TO`,
> acentanın kendi kanalı); müşteriye, tedarikçiye veya misafire **asla** gitmez ve uygulamanın mesaj akışından (karar kutusu,
> outbox) geçmez. Değişmez kural 6'nın izin verdiği "acentanın kendi yöneticisine sistem bildirimi" kapsamındadır; içerikte kişisel
> veri yoktur (yalnız kontrol adları, yüzdeler, zaman). `ALERT_MAIL_TO`'ya acenta dışı adres yazmayın.

**Dış çalışma süresi izleme (önerilir, tamamlayıcı):** sunucu tamamen kapanırsa `health-check.sh` de çalışmaz. UptimeRobot,
Better Stack vb. ücretsiz bir hizmet `https://app.worldmiceclub.com/api/ready` ve `/api/health/worker` adreslerini 1–5 dakikada
bir sorgulasın. İstenirse `ALERT_CMD` yerine / yanında healthchecks.io benzeri bir "ölü adam" ping'i de kullanılabilir.

### 6.5 Güncelleme

```bash
cd /opt/mice
scripts/backup-docker.sh                     # önce yedek (bölüm 6.2)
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
4. Hedef: veri kaybı en çok **≈ 5 dakika** (sürekli WAL arşivi, `archive_timeout=300`; bölüm 6.2.1). Belirli bir ana dönmek için
   `scripts/pitr-restore.sh '<zaman>+03'` + bölüm 6.2.2 adımları. WAL arşivi çalışmıyorsa (alarm) son çare günlük döküm (≤ 24 saat).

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
- [ ] Şifre politikası: en az 10 karakter, harf + rakam (kodda, davet / kurulum bağlantısında); varsayılan şifre yok (`bootstrap`). **Şifreyle girişi kapatma ayarı** (`passwordLoginEnabled`, yalnız SSO) kurallardan yönetilir; yönetici her zaman şifreyle girebilir. Pilotta açık bırakmak makul
- [ ] SSO kullanılacaksa: Google "Internal" / Entra uygulaması, yönlendirme adresi `https://app.worldmiceclub.com/api/mail/oauth/<google|microsoft>/callback` ve SSO adresleri kayıtlı; `OAUTH_*` / `SSO_*` değişkenleri `.env`'de (compose hepsini geçirir)
- [ ] Her yönetici ve imzalamaya yetkili kişide Face ID / cihaz anahtarı kayıtlı; kayıp telefon için "oturumları kapat" (`revoke-sessions`) yönetici işlemi biliniyor
- [ ] Yedekler **GPG ile şifreli**, sunucu dışına kopyalanıyor; geri yükleme testi yapıldı; GPG özel anahtarı ve `GUEST_DATA_KEY` / `OUTBOX_DATA_KEY` yedeği güvenli yerde
- [ ] AI: `ANTHROPIC_API_KEY` yalnız `.env`'de; `AI_ALLOW_BINARY_DOCS=false` kararı verildi (PDF / görseller modele gitsin mi? KVKK [Ürün kararı]). Misafir verisi modele gönderilmez (kodda)
- [ ] E-posta: SPF, DKIM, DMARC kayıtları yayında; test iletisi spam'e düşmüyor
- [ ] KVKK: aydınlatma metni ve açık rıza metni avukatça onaylı; link: `https://worldmiceclub.com/<AYDINLATMA-METNI-LINKI>` (yer tutucu, yayından önce doldurulacak); yurt dışı aktarım (AI sağlayıcı, AB barındırma, e-posta) için dayanak [Doğrulanmalı]. link Kurallar → "KVKK aydınlatma metni linki" alanına girildi (rooming formu, teklif sayfası, tedarikçi portalı, anket altında görünür)
- [ ] Otomatik güvenlik güncellemeleri açık; `docker compose` imajları ayda bir yeniden derleniyor
- [ ] İzleme: `scripts/health-check.sh` cron'da (5 dk), `ALERT_CMD` deneme iletisi yöneticiye ulaştı; dış çalışma süresi izleme kurulu; `docker compose ps` worker `healthy`
- [ ] Yedek: `scripts/backup-docker.sh` cron'da, GPG şifreli, sunucu dışı kopya hook'u çalışıyor, ilk geri yükleme testi yapıldı
- [ ] WAL / PITR: `archive_mode=on`, `scripts/pitr-backup.sh full` haftalık cron'da, `pitr-restore.sh` tatbikatı ve `backup-verify.sh` yapıldı (bölüm 6.2.4); S3 kullanılıyorsa `PITR_S3_CIPHER_PASS` sunucu dışında da saklı
- [ ] Açılışta `docker compose logs api | grep WARNING` boş (AI_PROVIDER=mock / anahtarsız uyarısı yok)

---

## 9. Eksikler / doğrulanacaklar

Rehberi hazırlarken depoda bulunamayan veya teyit gerektiren noktalar. Öncelik: **K** = pilottan önce, **O** = pilot sırasında, **D** = sonra.

| # | Öncelik | Eksik / doğrulanacak | Etki ve öneri |
|---|---|---|---|
| 1 | ~~K~~ **Kapandı** | ~~Üretim kiracı + ilk yönetici açılış komutu yok~~ | `npm run bootstrap -w apps/api -- …` / `docker compose run --rm bootstrap …` (bölüm 5.3): tek acenta, `DEFAULT_RULES`, boş listeler, ilk yönetici şifresiz + tek kullanımlık kurulum bağlantısı (72 saat, yalnız SHA-256 saklanır), tekrar çalıştırmada reddeder, `--reissue-link`. Owner bağlantısı yalnız acenta satırı için |
| 2 | ~~K~~ **Kapandı** | ~~Kullanıcı ekleme / davet yok~~ | `POST /api/users` (yalnız yönetici) + Kullanıcılar ekranında "Kullanıcı davet et"; kullanıcı kabul edene kadar pasif; davet e-postası yöneticinin adresinden (insan başlatmalı gönderim); `/davet/:token` sayfasında şifre (güç kontrolü) veya aynı e-postayla SSO; tek kullanımlık, süreli, denetim kaydı |
| 3 | ~~K~~ **Kapandı** | ~~Compose birçok değişkeni konteynere geçirmiyor~~ | api ve worker `env_file: .env` ile **tüm** değişkenleri alır; `x-app-env` yalnız Docker'a özgü değerleri (DB adresi, `NODE_ENV`, `TZ`, `JWT_TTL`, `LOGIN_RATE_LIMIT` …) ezer; owner şifresi api / worker'da boşaltılır |
| 4 | ~~K~~ **Kapandı** | ~~Saat dilimi (`TZ`)~~ | `TZ=Europe/Istanbul` `.env.example` ve compose'ta. Kodda doğrulandı: 08:30 / 18:00 özet yuvaları (`nextDigestSlot`), 15:45 TCMB (`fxAutoImportAfter`), sessiz saatler, 18:00 günlük özet acenta saat dilimiyle (`Intl`, `businessHours.timezone`) hesaplanır; günlük özetin "bugün" sınırı DB oturum saatinden acenta saatine düzeltildi |
| 5 | ~~K~~ **Kapandı** | ~~Yedek betiği Docker içindeki veritabanına bağlanamıyor~~ | `scripts/backup-docker.sh` (`docker compose exec -T db pg_dump` → gzip → GPG → SHA-256 → saklama → sunucu dışı hook) + `scripts/restore-docker.sh`; cron satırı bölüm 6.2 |
| 6 | ~~O~~ **Kapandı** | ~~WAL / PITR (RPO 15 dk) için araç yok~~ | `db` imajında pgBackRest 2.60.1 (`docker/db/`): sürekli WAL arşivi, `archive_timeout=300` → **RPO ≤ 5 dk**; haftalık tam yedek `scripts/pitr-backup.sh`; yerel depo + isteğe bağlı şifreli S3 kopyası (`PITR_S3_*`, sırlar yalnız `.env`); PITR saklama 35 gün (döküm politikası aynen: 35 gün + 12 ay); `scripts/pitr-restore.sh` canlının **yanına** ayrı konteyner + volume (canlıyı reddeder), `--export`; haftalık `scripts/backup-verify.sh`. Bölüm 6.2.1–6.2.4. Sunucuda ilk deneme: madde 16 |
| 7 | ~~O~~ **Kapandı** | ~~Disk doluluğu alarmı ve merkezi izleme yok~~ | `scripts/health-check.sh` (cron 5 dk): `/api/ready`, `/api/health/worker`, disk (veri volume'u + host yolları, eşikler `.env`), döküm yaşı, WAL arşiv hatası / gecikmesi, pgBackRest yedek yaşı, doğrulama yaşı, TLS bitişi; `ALERT_CMD` (`scripts/alert-send.sh` mail / ntfy / Telegram / Slack / webhook); durum dosyasıyla tekrar önleme (değişince + günde bir hatırlatma + düzelme). Yalnız acentanın kendi yöneticisine (kural 6). Bölüm 6.4. Dış çalışma süresi izleme yine önerilir |
| 8 | ~~O~~ **Kapandı** | ~~`.env.example` varsayılanı `AI_PROVIDER=mock`~~ | Varsayılan `claude` ("mock yalnız geliştirme/test" notuyla); üretimde `mock` veya boş anahtar → API açılışta `WARNING` logu |
| 9 | ~~O~~ **Kapandı** | ~~KVKK aydınlatma metni linki ayarı yok~~ | Kural `kvkkNoticeUrl` (Kurallar ekranı, yalnız yönetici, `https://` doğrulaması); rooming formu, müşteri teklif sayfası, tedarikçi portalı ve anket sayfası altında; boşsa "Aydınlatma metni talep üzerine iletilir". Metnin kendisi avukatla [Doğrulanmalı] |
| 10 | O | `npm run vapid:generate` ve `fx:tcmb` betikleri API imajında `npm` ile çalışıyor mu (imajda yalnız API çalışma dosyaları var) | Çalışmazsa betikleri `docker compose run --rm api <komut>` biçiminde sarmak gerekir |
| 11 | O | OAuth e-posta (Gmail / Graph), WhatsApp Cloud API ve SMS **canlı hesapla denenmedi** (`.env.example` notları) | Pilotta SMTP kullanın; diğerleri ayrı bir kabul testi ister [Doğrulanmalı] |
| 12 | D | Sunucu boyutu (CPU / RAM / disk) ölçüme dayanmıyor; sağlayıcı, bölge ve fiyat seçilmedi; AB / TR barındırma ve yurt dışı aktarım hukuki dayanağı | [Doğrulanmalı] — avukat (S-05, D-04) |
| 13 | D | Tek sunucu = tek hata noktası; RTO ≤ 4 saat hedefi için ikinci sunucuda hazır kurulum betiği yok | Rehber bu belge + yedekten kurulum olarak kullanılabilir; kurtarma tatbikatı yapılmalı |
| 14 | D | Apple Team ID ve Play SHA-256 parmak izi gerçek değil (yer tutucu); mağaza uygulaması pilot dışı | `docs/13` |
| 15 | D | Docker log döndürme ayarı, imaj güncelleme politikası (taban imaj yamaları) ve sırların düzenli döndürülmesi tanımlı değil | Sysadmin runbook'una eklenmeli. `db` imajı artık sabit sürümlü (`16.16-alpine3.25`, pgBackRest 2.60.1): PostgreSQL küçük sürüm yamaları Dockerfile'da elle artırılır |
| 16 | K (kurulum günü) | WAL / PITR ve alarmlar Docker'lı sunucuda **henüz çalıştırılmadı** (geliştirme ortamında Docker daemon yok; mantık yerel PostgreSQL 16 + gerçek pgBackRest ile doğrulandı, S3 deposu hiç denenmedi) | Bölüm 6.2.4 kontrol listesi: imaj derlemesi + pgBackRest sürümü, `archive_mode=on`, ilk tam yedek, S3 + şifreleme, `pitr-restore.sh` tatbikatı, `backup-verify.sh`, `ALERT_CMD` denemesi [Doğrulanmalı] |
