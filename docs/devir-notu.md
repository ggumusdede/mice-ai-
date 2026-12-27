# Devir notu — yeni oturum buradan devam eder

> Tarih: 27.12.2026 · Ürün: **World MICE Club (WMC)** · Developer: Mert Özgün
> Repo: `ggumusdede/mice-ai-` · Branch: `claude/ultracode-software-dev-zji961` · Son commit: bu notu ekleyen commit (`git log -1`);
> ondan önceki iş commit'i `c6d2c98`.

## 1. Önce okunacaklar (sırayla)
1. `CLAUDE.md` — **ana çatı** (9 değişmez kural). Çelişen her istek ürün sahibine sorulur; eklemeli değişiklik serbest.
2. `docs/wmc-roadmap.md` — 42 maddelik roadmap (madde başlıkları henüz yazılmadı, bkz. §4).
3. `docs/12-v05-kararlar.md` — ürün sahibinin bütün kararları (S-01…S-26, D, M, L, B, F, P, V5-Q, K-1, OPS-1, T-1…T-3).
4. `docs/prd/PRD-v0.5.md` — geçerli PRD (§20–23 önceliklidir).
5. `docs/README.md` "Uygulama durumu" tablosu — özellik bazında ayrıntılı durum.
6. `docs/15` pilot kurulum rehberi, `docs/16` kurulum günü kontrol listesi, `docs/17` kullanıcı rehberi.

## 2. Roadmap durumu (ürün sahibinin bildirdiği)
| Aralık | Durum |
|---|---|
| 1–21 | ✅ Tamamlandı |
| 22–27 | 🔄 Devam ediyor |
| 28–41 | ⏳ Kalan |
| 42 | ⏳ Canlı lansman |

Madde bazında eşleştirme yapılamadı: 42 maddenin metni bu oturuma gelmedi. Kodda **biten** başlıca işler (roadmap'e
eşlenmeyi bekliyor):
- v0.5 çekirdeği: projeler, RFQ/teklif kıyas, müşteri teklifi (yönetici onayı + Face ID), karar kutusu, finans/kapanış, kur,
  marj/markup kuralları, tedarik, ekip/vekil/nöbet, saha, KVKK, AI kapıları (`aiGate`), mobil (Capacitor) sarmalayıcı.
- Pilot altyapısı: acenta açma komutu, kullanıcı daveti, Docker Compose, günlük yedek + **sürekli yedek (pgBackRest, RPO ≈ 5 dk)**,
  sağlık kontrolü + uyarı (e-posta + WhatsApp, OPS-1), worker sağlık ucu.
- v0.6: 20.000 kayıtlık toplu yükleme + mükerrer önerisi, kişi verisi gizliliği (K-1), mükerrer kayıt birleştirme,
  TR + EN arayüz (sunucu mesajları dahil).
- Pilot paketi (docs/16–17, örnek veri), Codespaces canlı inceleme (`.devcontainer/`, README "Canlı demo").

Testler (son tam çalıştırma): domain 379, ai 113, web 84, api 382 (+12 ops), e2e 32/32; GitHub CI 6/6 yeşil (`e041d16` ve sonrası).

## 3. Açık kararlar (ürün sahibinde)
| Konu | Durum |
|---|---|
| Faz A — kurumsal bilet talebi akışı (`docs/18`) | Tasarım + T-1…T-3 kararları var; **roadmap'te yok → başlanmadı**, kapsam kararı bekleniyor |
| 42 maddenin metni | Repoya yazılması için yapıştırılması bekleniyor |
| Mevcut koddaki teknik adlar | `@mice/*` paket adları, `mice_app` DB rolü, `WEBAUTHN_RP_NAME` varsayılanı ("MICE AI Operations OS") **kodda** duruyor; dokümanlar WMC'ye güncellendi. Kod içi ad değişikliği ayrı iş (karar: yapılsın mı?) |
| `[Ürün kararı]` / `[Doğrulanmalı]` işaretli maddeler | `docs/12`, `docs/14`, `docs/09` içinde; avukat / mali müşavir teyidi bekleyenler |

## 4. Bilinen eksik veriler / dış bağımlılıklar
- **Kalıcı hosting + DNS** (`app.worldmiceclub.com`): yok. Pilotun tek engeli. Kurulum `docs/16` ile ~1 gün.
- **Anthropic API anahtarı**: yok; her yerde `AI_PROVIDER=mock` çalışıyor.
- **KVKK**: aydınlatma metni + rıza metinleri avukat görüşü bekliyor (`kvkkNoticeUrl` kuralı boş); K-1 yorumları teyit.
- **Mali müşavir**: kur/kapanış kuralları teyidi (`docs/14` §7).
- **E-posta OAuth** (Google Workspace / Microsoft 365), **Meta WhatsApp Business**, **SMS** sağlayıcısı: hesap yok, canlı kanal
  hiç denenmedi.
- **Apple Developer (D-U-N-S) / Google Play**: mağaza uygulaması için hesap yok.
- **GDS/NDC** (S-16, Faz 3): lisans/sertifikasyon belirsiz.
- Sunucuda doğrulanacaklar: pgBackRest imajının çalışması, uzak (S3) yedek, geri yükleme tatbikatı (`docs/15` §6.2.4).

## 5. Çalışma düzeni (kısa)
- Postgres yerelde: `bash scripts/db-start.sh` (konteyner yenilenince tekrar).
- Testler: `npm run typecheck`; vitest `packages/domain`, `packages/ai`, `apps/web`; API testleri
  `TEST_DATABASE_URL=postgres://mice_app:mice_app@localhost:5432/<db>` + `TEST_MIGRATION_DATABASE_URL=postgres://postgres@localhost:5432/<db>`
  (süper kullanıcı URL'si RLS testlerini bozar); e2e `node e2e/run-all.mjs` (CI ortamıyla: TZ=Europe/Istanbul, LOGIN_RATE_LIMIT=1000,
  INBOUND_EMAIL_SECRET, migrate + seed --reset, API :3001, `vite preview` :4173).
- Son migration `035`; yeni tablo → `apply_standard_policies` + `apply_tenant_foreign_keys`.
- GitHub: `gh api` REST (MCP GitHub araçları kapalı). Her iş sonrası commit + push (stop hook ister).
- Kullanıcıyla Türkçe, sade; seçenekli sorular tek tek; ana çatıya dokunan her şey önce sorulur.
