# 16 — Pilot kurulum günü kontrol listesi

Tek sayfalık özet. Ayrıntı ve açıklamalar: [15 — Pilot kurulum rehberi](15-pilot-kurulum-rehberi.md) (bölüm numaraları aşağıda parantezde).
Adres: `https://app.worldmiceclub.com`. Komutlar sunucuda, `deploy` kullanıcısıyla ve `/opt/mice` klasöründe çalışır.

## A. Sahip getirir (kurulumdan önce hazır olsun)

- [ ] **Sunucu:** Ubuntu 24.04, en az 2 vCPU / 4 GB RAM / 40 GB disk (önerilen 4 / 8 / 80); SSH anahtarı ile erişim (15 → 1, 2)
- [ ] **Alan adı:** `app.worldmiceclub.com` için sunucu IP'sine A (ve varsa AAAA) kaydı; `dig +short app.worldmiceclub.com` doğru IP'yi göstermeli (15 → 4)
- [ ] **Anthropic API anahtarı** (console.anthropic.com); anahtar yoksa yapay zekâ sahte (mock) çalışır, pilotta işe yaramaz (15 → 1)
- [ ] **E-posta:** SMTP bilgileri (sunucu, port, kullanıcı, şifre) ve alan adı için SPF + DKIM + DMARC. Gmail / Outlook OAuth uygulaması isteğe bağlı; canlı denenmedi, pilotta SMTP önerilir (15 → 3.2)
- [ ] **Yedek:** ikinci konum (farklı sağlayıcıda S3 uyumlu depo veya ikinci sunucu) ve yedek GPG **açık** anahtarı (gizli anahtar sunucuya konmaz) (15 → 6.2)
- [ ] **Avukat:** KVKK aydınlatma metni `https://` adresinde yayında; açık rıza metni onaylı; yurt dışı aktarım (yapay zekâ sağlayıcı, AB barındırma, e-posta) dayanağı [Doğrulanmalı]
- [ ] **Mali müşavir:** salt okur hesap için e-posta adresi; ana para birimi kararı (TL / EUR / USD); kur ve vergi notları için teyit [Doğrulanmalı]
- [ ] **İlk yönetici:** ad, e-posta, telefonunda Face ID / cihaz anahtarı; "IATA var mı?" cevabı
- [ ] **Pilot ekibi listesi:** ad, e-posta, rol (1 yönetici, 1–2 satış, 1 operasyon, 1 finans)
- [ ] **Paralel eski yöntem** (Excel / e-posta) pilot boyunca sürecek; ekip bunu biliyor (15 → 7, geri dönüş)

## B. Kurulum adımları (sysadmin)

1. Sunucu: kullanıcı, SSH sıkılaştırma, güvenlik duvarı (22, 80, 443), Docker (15 → 2)
   ```bash
   sudo ufw allow 22/tcp && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw enable
   curl -fsSL https://get.docker.com | sudo sh && docker compose version
   ```
2. [ ] Depoyu çek ve sürümü not et (15 → 3.1)
   ```bash
   git clone git@github.com:ORG/REPO.git /opt/mice && cd /opt/mice && git log --oneline -1
   ```
3. [ ] `.env` hazırla; her sır ayrı: `openssl rand -base64 48` (15 → 3.2). Sırları parola yöneticisine kaydet; `GUEST_DATA_KEY`, `OUTBOX_DATA_KEY`, `MAIL_TOKEN_KEY` sonradan değişmez
   ```bash
   cp .env.example .env && chmod 600 .env
   ```
   Zorunlu: `POSTGRES_PASSWORD`, `APP_DB_PASSWORD`, `JWT_SECRET`, `GUEST_DATA_KEY`, `OUTBOX_DATA_KEY`, `PUBLIC_BASE_URL`, `CORS_ORIGIN`, `WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGIN`, `ANTHROPIC_API_KEY`, `AI_PROVIDER=claude`, `TRUST_PROXY=1`, `TZ=Europe/Istanbul`, `EMAIL_PROVIDER=smtp` + `SMTP_*`. `ALLOW_DEV_BIOMETRIC` **boş** kalacak.
4. [ ] Dosyayı doğrula (15 → 3.3)
   ```bash
   docker compose config -q && echo "compose geçerli"
   grep -E '^(JWT_SECRET|GUEST_DATA_KEY|APP_DB_PASSWORD|POSTGRES_PASSWORD)=' .env | sed 's/=.*/=***/'
   ```
5. [ ] HTTPS: Caddy kur, Caddyfile'ı yaz (web portu yalnız `127.0.0.1:8080`) (15 → 4)
   ```bash
   sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
   ```
6. [ ] Başlat: veritabanı, migrate (tek sefer), api, web; sonra worker (15 → 5.1)
   ```bash
   docker compose up -d --build
   docker compose --profile worker up -d
   docker compose ps
   docker compose logs migrate | tail -20
   ```
   (Migrate elle yeniden gerekirse: `docker compose run --rm migrate`.)
7. [ ] **İlk acenta ve yönetici** (15 → 5.3). Demo verisi (`seed`) **asla** çalıştırılmaz
   ```bash
   docker compose run --rm bootstrap --agency "World MICE Club" --admin-email ayse@worldmiceclub.com \
     --admin-name "Ayşe Yılmaz" --base-currency EUR --iata no
   ```
   Ekrana yazılan tek kullanımlık bağlantıyı (72 saat) yöneticiye güvenli kanaldan ilet. Süresi dolarsa aynı komut + `--reissue-link`.
8. [ ] Yedek (15 → 6.2): GPG açık anahtarını içe aktar, `.env`'e `BACKUP_*` satırlarını yaz, dene, cron'a ekle
   ```bash
   sudo mkdir -p /var/backups/mice && sudo chown deploy:deploy /var/backups/mice
   gpg --import yedek-acik-anahtar.asc
   scripts/backup-docker.sh --dry-run
   scripts/backup-docker.sh
   crontab -e     # ekle:  15 2 * * * cd /opt/mice && scripts/backup-docker.sh >> /var/log/mice-backup.log 2>&1
   ```
9. [ ] Geri yükleme denemesi (yedek gerçekten açılıyor mu) (15 → 6.2)
   ```bash
   scripts/restore-docker.sh /var/backups/mice/mice-<TARİH>.dump.gz.gpg mice_restore
   docker compose exec db psql -U postgres -d mice_restore -c "SELECT count(*) FROM projects"
   docker compose exec db psql -U postgres -c "DROP DATABASE mice_restore"
   ```
9a. [ ] **WAL arşivi / zamana geri dönüş** (15 → 6.2.1–6.2.4; `.env`'e `PITR_*`, S3 kullanılıyorsa `PITR_S3_*` + `PITR_S3_CIPHER_PASS`)
   ```bash
   docker compose exec db psql -U postgres -c "SHOW archive_mode"      # on
   scripts/pitr-backup.sh full && scripts/pitr-backup.sh --info        # status: ok (S3 varsa repo2 + cipher)
   scripts/pitr-restore.sh '<5 dk önce, ör. 2026-12-11 14:30:00+03>' --volume mice_pitr_drill   # sayılar + süre deftere
   scripts/pitr-restore.sh --cleanup --volume mice_pitr_drill
   scripts/backup-verify.sh                                            # .verify-last-ok oluştu
   ```
   Kontrol listesinin tamamı: 15 → 6.2.4.
10. [ ] Sağlık kontrolleri
    ```bash
    curl -s http://127.0.0.1:8080/api/ready          # 200
    curl -s https://app.worldmiceclub.com/api/health # "db":"up"
    curl -s https://app.worldmiceclub.com/api/health/worker
    curl -I https://app.worldmiceclub.com/healthz    # 200, ok
    docker compose ps worker                         # healthy
    docker compose logs api | grep WARNING           # boş olmalı
    ```
11. [ ] Alarm: `.env`'e `ALERT_CMD` (ör. `scripts/alert-send.sh mail` + `ALERT_MAIL_TO` = acentanın kendi yöneticisi) (15 → 6.4)
    ```bash
    scripts/alert-send.sh mail                    # deneme iletisi yöneticiye ulaştı mı
    scripts/health-check.sh --print               # tüm satırlar OK
    crontab -e     # ekle (bölüm 8'deki yedek satırının yanına):
    # 20 3 * * 0   cd /opt/mice && scripts/pitr-backup.sh full >> /var/log/mice-pitr.log 2>&1
    # 40 4 * * 1   cd /opt/mice && scripts/backup-verify.sh >> /var/log/mice-backup-verify.log 2>&1
    # */5 * * * *  cd /opt/mice && scripts/health-check.sh >> /var/log/mice-health.log 2>&1
    ```
12. [ ] Dış izleme (UptimeRobot vb.): `/api/ready` ve `/api/health/worker` her 1–5 dakikada (15 → 6.4) — sunucu tamamen kapanırsa `health-check.sh` de çalışmaz

## C. İlk gün doğrulaması

- [ ] Yönetici bağlantıyla şifresini belirledi, giriş yaptı, **Face ID / cihaz anahtarı** ekledi (telefonda ve bilgisayarda)
- [ ] `demo1234` ile giriş **başarısız** (demo verisi yok)
- [ ] `docker compose exec api printenv ALLOW_DEV_BIOMETRIC` boş; `printenv NODE_ENV` = `production`
- [ ] `ss -tlnp`: 5432 ve 3001 dışarıya açık değil, 8080 yalnız `127.0.0.1`
- [ ] Yönetim → Kurallar: ana para birimi, markup hedefi (%15), onay eşikleri, iş saatleri, **KVKK aydınlatma metni linki** girildi (15 → 5.4)
- [ ] Yönetim → Kullanıcılar → "Kullanıcı davet et": pilot ekibi davet edildi; en az bir kişi daveti kabul etti
- [ ] Test e-postası gitti, gelen kutusunda (spam değil) ve gönderen doğru kişinin adresi; `docker compose logs api | grep -i smtp` hatasız
- [ ] Bir deneme talebi → proje açıldı → karar kutusunda kart göründü; onaylanınca kayıt oluştu
- [ ] TCMB kuru geldi (Kurlar ekranı); gelmediyse elle girildi
- [ ] İlk yedek `/var/backups/mice` altında (`.dump.gz.gpg` + `.sha256`) ve sunucu dışına kopyalandı
- [ ] İlk pgBackRest tam yedeği var, `pg_stat_archiver.failed_count` artmıyor, PITR tatbikatı yapıldı; `crontab -l` dört satır
- [ ] Ekibe [17 — İlk gün kullanıcı rehberi](17-ilk-gun-kullanici-rehberi.md) ve `docs/ornek-veri/` dosyaları verildi
- [ ] Sürüm etiketi (`git rev-parse --short HEAD`) ve tüm sırların yeri deftere yazıldı

## D. Geri dönüş (rollback) (15 → 7)

1. **Yeni sürüm bozdu:** önce `scripts/backup-docker.sh`; sonra
   ```bash
   git log --oneline -5 && git checkout <iyi-sürüm>
   docker compose --profile worker build && docker compose --profile worker up -d
   curl -s https://app.worldmiceclub.com/api/ready
   ```
   Migration'lar yalnız ileri gider; şema değiştiyse kod tek başına geri alınmaz, yedekten geri yükleme gerekir.
2. **Veri bozuldu:** `docker compose stop api worker web`; son sağlam yedeği **yanına** geri yükle (`scripts/restore-docker.sh … mice_restore`), doğrula, `DATABASE_URL`'i yeni veritabanına çevir. Canlı veritabanının üzerine yazma.
3. **Pilot durdu:** ekip Excel / e-postaya döner; sistemdeki veri silinmez, salt okunur kalır.
4. Beklenen veri kaybı en çok ≈ 5 dakika (sürekli WAL arşivi); belirli bir ana dönmek: `scripts/pitr-restore.sh '<zaman>+03'` → `--export mice_pitr` → ad değiştirme (15 → 6.2.2). WAL arşivi çalışmıyorsa son çare günlük döküm (≤ 24 saat).
