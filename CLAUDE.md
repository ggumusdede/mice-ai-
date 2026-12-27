# World MICE Club (WMC) — çalışma kuralları (Claude / geliştirici ajanlar için)

Bu repo, ürün sahibinin PRD'sine (ürün adı **World MICE Club**, kısa adı **WMC**; eski çalışma adı "MICE AI Operations OS" kullanılmaz; PRD şu an **v0.5** — `docs/prd/PRD-v0.5.md`) göre geliştirilir.
PRD v0.5'te Bölüm 20–23 ve Bölüm 21 "Nihai karar" sütunu, eski bölümlerle ve `docs/12` ile çelişkide önceliklidir. Yeni PRD sürümleri (v0.5, v0.6 …)
geldikçe geliştirme bu sürümlere göre devam eder.

## Değişmez kural: ana çatıyı sormadan bozma
- Aşağıdaki "ana çatı" kararları ürün sahibine **sorulmadan değiştirilmez**. Yeni bir PRD sürümü veya bir görev bunlarla
  çelişiyorsa: işi durdur, çelişkiyi (mevcut kurgu ↔ yeni istek, etkilenen dosyalar, seçenekler) ürün sahibine sor, cevaba göre ilerle.
- Çelişmeyen, ek (additive) değişiklikler serbesttir; yine de testleri yeşil tut.

### Ana çatı (mimari kararlar)
1. Monorepo: `packages/shared` (tipler + HTTP sözleşmesi `api.ts`), `packages/domain` (saf iş kuralları), `packages/ai`
   (Claude + deterministik mock), `apps/api` (Fastify + PostgreSQL), `apps/web` (React + Vite PWA), `apps/mobile` (aynı web kodunu Capacitor ile saran
   iOS/Android mağaza uygulaması — ürün sahibi kararı 23.11.2026; ayrı mobil kod tabanı yok). Sözleşme değişiklikleri **eklemeli**.
2. Veri: PostgreSQL, her kayıtta `tenant_id`, FORCE RLS (`apply_standard_policies`), kiracı-kapsamlı FK (`apply_tenant_foreign_keys`),
   uygulama `mice_app` (süper kullanıcı değil) rolüyle `withTenant` içinde çalışır. İleride (SaaS açılışı, avukat görüşünden sonra)
   tedarikçi/tesis veri havuzu bu izolasyonun kontrollü bir istisnası olacak; v0.5'te uygulanmaz (PRD v0.5 §22.6, 29.11.2026).
3. Silinmez kayıt + append-only `audit_log`; DELETE yok (durum alanları kullanılır).
4. Tek doğru kaynak: belgeler veriden üretilir; veri değişince bağlı belgeler `stale` olur ve yeniden üretilmeden gönderilemez.
5. Onay kapıları karar kutusu (`decisions`) üzerinden; para/sözleşme/müşteri teklifi onayında biyometrik (WebAuthn / cihaz anahtarı)
   step-up. Müşteri teklifi **her zaman** yönetici/vekil onayında ve **her seferinde** Face ID; kişi bazlı yetki müşteri tekliflerine
   uygulanmaz. `margin_override` ayrı biyometrik kapı değildir — marj durumu teklif onay kartında renk + gerekçe olarak görünür
   (PRD v0.5 §22.1, §22.3, 29.11.2026).
6. AI yetkisi kapalı liste (`packages/shared/src/ai-authority.ts`); yasak işlemler hem kodda hem DB guard'larında engelli;
   AI yalnız `aiGate` / `createAiService` üzerinden; dışarıya giden her mesaj insan onaylı ve insanın adresinden. **Hiçbir dış
   mesaj otonom gitmez — RFQ hatırlatması dahil** (`supplier_rfq_reminder` istisnası kaldırıldı; worker hızlı onay kartı oluşturur)
   (PRD v0.5 §22.2, 29.11.2026). Yalnız iki **sistem bildirimi** istisnadır (ürün sahibi kararı 05.12.2026): misafire giden KVKK
   rıza bildirimi (geri çekme linkiyle) ve acentanın kendi yöneticisine giden kritik bildirim yedeği (WhatsApp/SMS). Terfi etmiş dış
   mesajları otomatik gönderen ayar yoktur.
7. Para birimi: her acenta ana para birimini (TL / EUR / USD) kendisi seçer ve değiştirebilir; değişiklik yeni projelere
   uygulanır, her proje oluşturulduğu andaki ana para birimiyle sabittir, raporlar çevrimle gösterir (ürün sahibi kararı
   22.11.2026, S-19; PRD v0.5 §22.5 ile teyit 29.11.2026). Markup (Kâr÷Alış) ve marj (Kâr÷Satış) her yerde ayrı.
   Marj kuralı: hedef altı **blok yoktur**; proje toplamında %15 markup hedefi (kural tablosunda) + renkli uyarı + hedef altında
   zorunlu gerekçe (PRD v0.5 §20.4, §22.4, 29.11.2026).
8. Kurallar/eşikler kodda değil `rules` tablosunda (yönetici değiştirir); `DEFAULT_RULES` yalnız varsayılan.
9. KVKK: misafir PII şifreli, rıza bazlı saklama, misafir verisi modele gönderilmez.

## Çalışma düzeni
- Her değişiklikten sonra: `npm run typecheck`, `packages/domain`, `packages/ai`, `apps/api`, `apps/web` vitest, `vite build`,
  ve iki tarayıcı senaryosu (`e2e/steps0-5.mjs`, `e2e/steps6-8.mjs`, ayrıca `e2e/` altındaki diğer senaryolar) yeşil olmalı.
- Yeni tablo: `apply_standard_policies('t')` + `apply_tenant_foreign_keys()`. Yeni migration numarası çakışmamalı.
- Açık ürün kararları `[Ürün kararı]`, hukuki/tedarikçi doğrulaması gerekenler `[Doğrulanmalı]` olarak dokümanda işaretlenir;
  ürün kararları kodda acenta kuralı (ayar) olarak, temkinli varsayılanla uygulanır.
- Dokümantasyon Türkçe (`docs/`); durum tablosu `docs/README.md` "Uygulama durumu" güncel tutulur.
