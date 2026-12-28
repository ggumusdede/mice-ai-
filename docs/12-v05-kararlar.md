# v0.5 — Ürün sahibi kararları (uzman paneli anketi, 22.11.2026)

Kaynak: [11-uzman-paneli.md](11-uzman-paneli.md) soruları S-01…S-26 + geliştirme soruları. "Panel önerisi" = kabul edilen öneri.

| # | Konu | Karar | Not / etkisi |
|---|---|---|---|
| S-01 | Otomatik dış mesaj | **Hızlı onay** (tek dokunuş, toplu kart, nöbetçi, eskalasyon); otomatik dış mesaj yok | Ana çatı 6 korunur |
| S-02 | Kurumsal WhatsApp/SMS | **Evet, şartlı**: sohbet bir kişiye atanmış, onaylayanın adı mesajda ve kayıtta; katılımcıya mesaj varsayılan kapalı | |
| S-03 | Tedarik derinliği | **Çekirdek**: kontrat fiyatı, allotment, release/attrition, opsiyon 1./2. sıra | Tam modül sonra |
| S-04 | Hedef segment | **Kongre de tam** (PCO dahil): kongre kayıt, yaka kartı, abstract v0.5 kapsamında | ⚠ Panel önerisinden büyük; kapsam ve süre artar |
| S-05 | Barındırma | **AB varsayılan + Kurumsal'da TR seçeneği** | [Doğrulanmalı] avukat |
| S-06 | Kapora önce | **Uyar + gerekçe + Face ID istisna**; acenta blok seçebilir | |
| S-07 | Teklif kur politikası | **Zorunlu alan, kur payı müşteriye gizli** (istenirse madde olarak) | |
| S-08 | Müşteri adı gizleme istisnası | **Açılabilir**: müşteri bazında, anlaşmalı oteller için, yönetici kararı, geri alınabilir | |
| S-09 | Kişisel hesaplar | **Kurumsal varsayılan, yönetici istisna verebilir**; kişisel WhatsApp yalnız "Projeye ilet" | |
| S-10 | Ekip sıralaması | **Yalnız yönetici görür** (isimli sıralama); çalışan sıralamayı görmez | |
| S-11 | Satış primi | **Acenta tercihine bağlı (opsiyonel ayar)**; açan acentada satışçı tahmini primini görür | Kural: `showEstimatedBonus` varsayılan kapalı |
| S-12 | Tedarikçiye söz skoru | **Acenta/proje düzeyi**, kişi sıralamasına girmez | |
| S-13 | Meşgul vekâleti | **Son tarihli kartlar vekile yönlenir**; otomatik onay asla yok | |
| S-14 | Mesai dışı bildirim | **Her zaman (acenta varsayılanı)**; acenta/çalışan isterse sessiz saat açabilir | |
| S-15 | Çevrimdışı PII | **Ad + oda + transfer grubu + telefon**, rol bazlı, şifreli, uzaktan iptal | |
| S-16 | Uçak bileti | **İkisi de**: IATA'lı acenta sistemden (GDS/NDC) bilet keser; IATA'sız acenta bilet acentası üzerinden yürütür (talep/takip/fatura) | ⚠ Panel önerisinden büyük; GDS entegrasyonu + lisans |
| S-17 | Müşteri faturası | **Şimdilik muhasebe programı**; sistemden kesim v0.7+ isteğe bağlı | |
| S-18 | Muhasebe sırası | **Mikro (v0.5 doğrulama) → genel CSV (v0.6) → anketle 2. program** | |
| S-19 | Para birimi | **Acenta seçer (TL/EUR/USD) ve değiştirebilir**; yeni projelere uygulanır | ⚠ **Ana çatı 7 değişti** (CLAUDE.md güncellendi) |
| S-20 | Açık kitap fiyatlama | **v0.6**, komisyonlar yalnız beyan | |
| S-21 | SaaS fiyat | **Kullanıcı bandı + AI kredisi** | Fiyatlar [Doğrulanmalı] |
| S-22 | Ayrılan acentanın verisi | **90 gün salt okunur + dışa aktarım → kripto silme/anonimleştirme**; ek: ücretli **salt okunur arşiv aboneliği** (bağlılık değerle sağlanır, veri rehin tutulmaz) | [Doğrulanmalı] avukat (KVKK, veri işleyen) |
| S-23 | Dönem kilidi | **v0.6, düzeltme belgesiyle** | |
| S-24 | Acentalar arası kıyas | **Önce hukuki görüş** (4054 + KVKK); uygunsa v0.7, açık onay + toplu anonim veri | |
| S-25 | Ses | **Varsayılan kapalı**, v0.6'da sunucu tarafı STT | |
| S-26 | 17 temkinli varsayılan | **Paket onay** | 11-uzman-paneli.md |
| D-1 | Kabul edilmiş teklif revizyonu | **Revize edilebilir** (Rev.N, müşteri yeniden onaylar); sözleşme varsa ek protokol akışıyla bağlanır | Mevcut 409 `QUOTE_ACCEPTED` kaldırıldı (uygulandı) |
| D-2 | Teklif kalitesi metrikleri | **Teklifi hazırlayan + onun küçük çekirdek ekibi** | Yeni "ekip (alt takım)" kavramı |
| D-3 | İlk yüklemede satış sorumlusu | **Evet**, isteğe bağlı sütun, kullanıcıyla eşleştirme | |

| M-1 | Mobil | **Mağaza uygulaması**: mevcut web uygulaması Capacitor ile iOS/Android'e sarılır, App Store / Google Play'e konur (yerel Face ID, APNs/FCM bildirim, güçlü çevrimdışı). v0.5-A'dan sonra. Apple/Google geliştirici hesabı gerekir | 23.11.2026; docs/08 güncellenecek; ana çatı 1'e `apps/mobile` eklendi |

| L-1 | Diller | **TR + EN (v0.6), sonra RU**: ekranlar, teklif PDF'i, müşteri/tedarikçi link sayfaları; yazışma taslakları ve belge okuma zaten TR/EN/RU | 23.11.2026; i18n altyapısı hazır (`apps/web/src/i18n`). **Durum (06.12.2026): TR + EN arayüz uygulandı** — dil anahtarı (üst çubuk, giriş, herkese açık sayfalar), kullanıcı başına tercih (`users.ui_language`, migration 031), herkese açık linklerde `?lang=` → tarayıcı dili → tr, teklif PDF'i EN varyantı (`projects.document_language`, yoksa müşterinin `preferredLanguage`'i). Sunucu kaynaklı metinler (API hata mesajları, AI uyarıları, karar özetleri) ve RU henüz yok; içe aktarma sayfası ayrı sözlükle (`v06import`) kendi ekibinde. |

| B-1 | Marka ve alan adı | **World MICE Club**, alan adı **worldmiceclub.com** (tanıtım/satış sitesi), uygulama **app.worldmiceclub.com**; uygulama kimliği `com.worldmiceclub.app`, URL şeması `worldmiceclub://` | 29.11.2026; uygulama kimliği ilk mağaza yüklemesinden sonra değiştirilemez |
| F-1 | Varsayılan kur payı | **%0** (`quoteFxBufferDefault`); teklif bazında eklenebilir, müşteriye gizli | 29.11.2026 |

| M-2 | Mobil dağıtım | **Kapalı dağıtım** (Apple Custom App / Google Play özel uygulama — yalnız davet edilen acentalar); önce TestFlight / Play iç test, herkese açık mağaza testten sonra değerlendirilir | 29.11.2026 |
| M-3 | Onay anahtarı donanım çipi | **Pilottan sonra** Secure Enclave / StrongBox'a taşınır | 29.11.2026 |

| P-1 | Pazarlık mesajı onayı (PRD v0.5 §20.5) | **Teyit edildi:** pazarlık yetkisi olan satışçı kendisi onaylar; sonuç proje markup'ını %15'in altına indiriyorsa onay yöneticiye gider | 29.11.2026 |
| P-2 | Pazarlık yetkisi kimde | **Yönetici atar** (kullanıcı ayarı); sistem veriyle (ör. 20 düzeltmesiz taslak) öneri yapar, karar yöneticinin | 29.11.2026 |

| V5-Q1 | §22.2 sistem bildirimleri | KVKK rıza bildirimi (misafire) ve yöneticiye kritik bildirim yedeği **istisna** — otomatik gider; ana çatı 6'ya yazıldı | 05.12.2026 |
| V5-Q2 | `outboundAutoSendRequiresStandingApproval` | **Kaldırıldı** — terfi etmiş dış mesaj da tek dokunuşla onaya gelir | 05.12.2026 |
| V5-Q3 | Bölünmüş teklif kararı | **Her seçenek kendi maliyetine göre ayrı** değerlendirilir (biri tek para birimi, diğeri bölünmüş olabilir) | 05.12.2026 |
| V5-Q4 | Ceza yansıtma önerisi | **Öneri yok** — sistem tedarikçi cezasını gösterir, müşteriye yansıtılacak tutarı yönetici yazar | 05.12.2026 |

| V5-Q5 | Yeni teklifte varsayılan markup | **%15 hedeften başlar** (`targetMarkup`); kanal avantajı önerisi tek dokunuşla uygulanabilir | 06.12.2026 |

| K-1 | İş kişisi iletişim verisinin gizliliği | Ürün sahibinin sözü: *"Admin herkesi görebilir, çalışan verileri toplu şekilde izinsiz göremez, indirilmez, kopyalayamaz, veriler şifresiz saklanır, müşteri verileri şifrelidir. Tedarikçi verileri şifresizdir"* → **müşteri** iletişim verisi (e-posta / telefon) şifreli + kör indeks; **tedarikçi** verisi şifresiz; yönetici her şeyi görür; çalışan listede maskeli görür, tek kayıt "Göster" (kayıtlı, günlük sınır), liste dışa aktarımı yalnız yönetici veya yöneticinin verdiği süreli "toplu veri erişimi"; kendi (D-2 ekip) projelerinin kayıtları maskesiz | 09.12.2026; uygulama aşağıda "Uygulama — v0.6 K-1". Cümledeki "veriler şifresiz saklanır" ifadesi, ardından gelen "müşteri verileri şifrelidir / tedarikçi verileri şifresizdir" ile birlikte **tedarikçi ve diğer iş verisi şifresiz, müşteri iletişim verisi şifreli** olarak okundu. **Teyit (09.12.2026, ürün sahibi):** (1) tedarikçi iletişim verisi çalışanlara **açık** görünür (maskesiz, "Göster" gerekmez, günlük sınırı tüketmez); tedarikçi listesinin **toplu dışa aktarımı** yine yalnız yönetici / süreli izin; (2) müşteri irtibat kişisi ad-soyad ve unvanı şifresiz (isimle arama + benzer isim mükerrer kontrolü); (3) günlük "Göster" sınırı varsayılanı **20** (`contactRevealDailyLimit`, yönetici değiştirir) |

## Kapsam etkisi
Panelin v0.5 tahmini (≈95–110 geliştirici-haftası) üç büyütmeyle artar: S-04 tam kongre (+≈15–25), S-16 GDS ile bilet kesimi (+≈15–20, lisans/sertifikasyon süresi hariç), S-19 acenta para birimi (+≈4–6). Önerilen sıralama `docs/11` §v0.5 tablosunda güncellenecek; GDS ve kongre kaydı için ayrı alt fazlar (v0.5-A çekirdek, v0.5-B kongre, v0.5-C bilet) önerilir.

## Uygulama — v0.5-A "Ekip, iletişim ve kontrol"

Migration `020_team_communication_control.sql` (yeni tablolar: `teams`, `on_call_shifts`, `customer_supplier_disclosures`,
`handovers`, `handover_reads`, `project_field_staff`, `field_packs` — hepsi `apply_standard_policies` + kiracı FK; diğerleri eklemeli
sütun). Sözleşme: `packages/shared/src/team.ts`; saf kurallar: `packages/domain/src/team-control.ts`; API: `routes/team.ts`,
`services/{team-control,handover,field-pack,customer-relations,team-reports}.ts`. Senaryolar `EK-01…EK-14`, e2e 19–21.

| # | Uygulama | Durum |
|---|---|---|
| S-01 | Dış mesaj kartlarında tek dokunuş ("Tek dokunuşla gönder"), 2+ kartta toplu kart ("N mesaj onay bekliyor — Hepsini onayla / Tek tek bak", `POST /api/decisions/batch-approve`: her kart ayrı karar + ayrı denetim izi, Face ID kartı girmez); nöbet çizelgesi (`/yonetim/ekip`), mesai dışı kart nöbetçiye atanır, `quickApprovalEscalationMinutes` (10) sonra nöbetçi → vekili → yönetici; hazır şablonlar (talebiniz alındı, gecikme/rötar, kriz, ödeme hatırlatması, opsiyon bırakma) → proje sayfasında "Hazır mesaj"; vadesi geçen fatura için worker hatırlatma kartı (`collectionReminderAfterDays`). Otomatik dış mesaj yok | ✅ |
| S-02 | WhatsApp/SMS taslağı yalnız kişiye atanmış sohbetten (`from_user_id`) gider (409 `CONVERSATION_UNASSIGNED`); onaylayanın adı mesaja eklenir ve `message_drafts.signed_by_name`'de; katılımcıya mesaj `participantMessagingDefault='off'`, proje bazında müşteri izniyle (gerekçe zorunlu) lojistik/açık | ✅ |
| S-08 | Müşteri × tedarikçi istisnası (yalnız yönetici, gerekçe zorunlu, geri alınabilir); `supplierRef(ctx, code, supplierId)` istisnalı otele tam kod, diğerlerine güvenli referans (RFQ, portal, hatırlatma, opsiyon uzatma) | ✅ (sözleşme / rooming / pazarlık çağrıları henüz `supplierId` geçmiyor → güvenli referans kalır) |
| S-09 | Posta kutusu bağlarken kurumsal alan adı denetimi (`corporateMailDomains`, kişisel sağlayıcılar engelli, 403 `PERSONAL_ACCOUNT_BLOCKED`), kişi bazlı yönetici istisnası; "Projeye ilet" (proje sayfası + PWA share target `/ilet`) | ✅ |
| S-10 | İsimli rapor yalnız yönetici; "Benim panom" (`/benim`, `GET /api/me/performance`) yalnız kendi rakamları | ✅ |
| S-11 | `showEstimatedBonus` (vars. kapalı) + `bonusFormula` (oran × tahsil edilmiş / gerçekleşen / planlanan kâr), açıklama metniyle | ✅ [Doğrulanmalı: İK/hukuk] |
| S-12 | Söz tutma skoru acenta + proje düzeyinde (`GET /api/reports/promise-keeping`): vadesi gelen tedarikçi ödemelerinden ödenenler + son tarihten önce ele alınan opsiyon kartları | ✅ (ödeme "zamanında" yerine "ödenmiş" sayılır — ödeme tarihi alanı yok) |
| S-13 | Son tarihli kart (`decisions.deadline_at`; yoksa detaydaki `optionUntil / ticketTimeLimit / releaseDate …`) bekleme + yaklaşma süresinde önce onaylayana kritik bildirim, ≥30 dk sonra kişinin meşgul vekiline (`users.deputy_user_id`); vekil karar verir (Face ID kapıları aynen), otomatik onay yok | ✅ |
| S-14 | Varsayılan "her zaman"; `quietHours` acenta + kişi (`/benim`) — rutin özetler pencere sonuna kalır, kritikler geçer | ✅ |
| S-15 | `POST /api/field/packs`: ad + oda + transfer grubu + telefon; saha kullanıcısı projede gruba atanmışsa yalnız o grup; anahtar bir kez döner (sunucuda yalnız özeti), cihazda AES-GCM + dışa aktarılamaz anahtar (IndexedDB); uzaktan iptal + süre (`fieldPackValidHours`); çevrimdışı kuyruk onay yollarını reddeder | ✅ [Doğrulanmalı: aydınlatma metni] |
| S-25 | `voiceFeaturesEnabled=false`; ses düğmesi kapalıyken görünmez | ✅ |
| S-26 | 17 madde kural olarak (`DEFAULT_RULES`), Kurallar → "Ürün kararları (v0.5)" altında gruplu ve kapalı; v0.6 işlerinin maddeleri yalnız varsayılan | ✅ (davranışı olan: #8, #10 kısmen; diğerleri ilgili özellik gelince okunur) |
| D-2 | Ekipler (`/yonetim/ekip`), lider; ekip performansı raporunda ekip satırları (teklif kalitesi yazar + ekip), lider `GET /api/reports/my-team-performance` (alfabetik, sırasız) | ✅ |
| D-3 | İlk yüklemede isteğe bağlı "Satış sorumlusu" sütunu (e-posta veya ad; eşleşmezse uyarı `SALES_OWNER_NOT_FOUND`/`AMBIGUOUS`) | ✅ |
| K-04/K-05 | Müşteride ilişki sahibi + yedek irtibat (`requireBackupContact`); devir-teslim (`/yonetim/devir`, `/devir/:id`): veriden paket, planlı (worker) / acil (Face ID) erişim kapatma (oturum, vekâlet, nöbet, posta jetonu, push, saha paketi), iş devri, "okudum" takibi; "Sistem neyi ölçer / ölçmez" sayfası (`/olcum`) | ✅ (AI destekli bilgi aktarım görüşmesi v0.6) |

## Uygulama — v0.5-A "Para ve tedarik çekirdeği"

Migration `019_base_currency_procurement.sql`; kod: `packages/domain/src/{base-currency,procurement,money-controls}.ts`,
`apps/api/src/services/{settings,procurement}.ts`, `routes/procurement.ts`; arayüz: Kurallar → "Ana para birimi" (`MoneyRules.tsx`),
proje → Teklifler sekmesi altında "Tedarikçi opsiyonları" + "Grup blokesi" (`ProcurementPanel.tsx`), Tedarikçiler → "Kontrat fiyatları",
teklif oluşturucuda katlanmış "Kur politikası", finans satırında "kapora önce" gerekçesi. Senaryolar: `docs/10` M-01…M-08.

| # | Uygulama | Durum |
|---|---|---|
| S-19 | `tenants.base_currency` (EUR / TRY / USD; mevcut acentalar EUR). Değişiklik: yalnız yönetici, gerekçe + **Face ID** karar kartı (`base_currency_change`, yalnız yönetici, AI yasak listesinde), audit. Proje oluşurken acentanın o anki para birimini alır (`projects.base_currency`, DB tetikleyicisi; sonradan değiştirilemez — `MI019`). Projenin tüm hesapları (normalizasyon, değerlendirme, teklif, marj/markup, P&L, kapanış, finans `amount_base`, gerçekleşen kâr `RealizedFx.base`) projenin para biriminde; kurlar mevcut tarihli tablodan (1 EUR = x) proje para birimine çevrilerek. Yeni kolonlar `*_base` + `base_currency`; eski `*_eur` kolonları kaldırılmadı, **EUR karşılığıyla dolmaya devam eder** (kullanımdan kalkıyor; EUR acentada = base). API alan adları (`*Eur`) uyumluluk için korundu: değerleri projenin ana para birimindedir (`baseCurrency` alanı eklendi). Acenta düzeyi raporlar (ekip performansı, haftalık rapor, yansıtılmayan farklar) acentanın **bugünkü** ana para birimine çevrilir, kur kaynağı `fxNote`'ta. Fiyat geçmişi / kanal fiyatı acenta geneli kıyas verisi olarak EUR'da saklanır, kıyasta proje para birimine çevrilir | ✅ |
| S-03 / K-11 | Kontrat fiyatı (`contract_rates`: tedarikçi × hizmet × oda tipi/pansiyon × geçerlilik, fiyat, para birimi, KDV dahil mi, koşullar; silinmez → arşiv). Kıyasta çıpa: değerlendirmede `contractBenchmark` ("Kontrat fiyatı"), kontratın üstündeki teklif risk satırı alır, kanal/geçmiş verisi yoksa fiyat sınıfını kontrat belirler | ✅ (dinamik BAR−%x, hacim taahhüdü v0.6) |
| S-03 / K-12 | Allotment (`allotment_blocks`): gecelik oda, release tarihi, attrition %, ceza %, isimsiz pickup, release geçmişi. Saf fonksiyonlar: `attritionPenalty`, `allotmentSummary`, `needsReleaseCard`. T-x (`allotmentReleaseWarningDays`, vars. 7) "release et / tut" kartı tahmini cezayla; karar insanın, release kaydı + tedarikçi bildirimi **onaylı taslak**; otomatik release yok (`allotment_release` AI yasak listesinde) | ✅ (çok otelli blok, sub-block v0.6+) |
| S-03 / K-13 | Opsiyon (`supplier_options`): 1./2. opsiyon sırası (2. opsiyon uyarısı), T-3 (`supplierOptionWarningDays`) "uzat / bırak / konfirme et" kartı → uzatma talebi taslağı insan onayıyla; "uzatıldı" kaydı bağlı müşteri teklif belgesini **eskitir** (DB tetikleyicisi) → teklif revize edilir, yeni opsiyon tarihi uzatılmış tarihi kullanır | ✅ |
| S-06 | Kapora önce: müşteri kuralında kapora varsa ve tahsil edilmemişse etkinlik öncesi / ön ödeme parçası için ödeme talebi → `warn` (vars.): 409 `DEPOSIT_FIRST_REASON_REQUIRED`, gerekçeyle talep → ödeme onay kartı "KAPORA ÖNCE İSTİSNASI", kritik, **Face ID**; istisna `meta.depositFirstException`'da (haftalık liste için). `block`: 409 `DEPOSIT_FIRST_BLOCKED`. Kural `depositFirstMode` | ✅ (haftalık istisna listesi ekranı v0.5-B) |
| S-07 | Kur politikası her teklifte zorunlu ve kayıtlı (`quotes.fx_policy`: kur kaynağı/tarihi, fiyat sabit son gün, kur payı %, piyasa kuru); boş alanlar varsayılanla dolar (kaynak/tarih = güncel kur, geçerlilik = opsiyon tarihi). Kur payı yalnız teklif para birimi ≠ ana para birimi iken; müşteri kuru = piyasa × (1+pay); iç P&L'de ayrı satır ("Kur payı — müşteriye gizli"), müşteri PDF'inde kur yazılmaz (`showFxBufferToCustomer` vars. kapalı); istenirse kur maddesi (`showFxClauseOnQuote`, `quoteFxClauseText`). **[Ürün kararı]** varsayılan kur payı `quoteFxBufferDefault` = **0** (müşteri fiyatı sorulmadan değişmesin; acenta kuraldan % verir, teklifte kişi değiştirir), üst sınır `quoteFxBufferMax` %15 | ✅ |
| D-1 | 409 `QUOTE_ACCEPTED` kaldırıldı: kabul edilmiş teklif revize edilir (Rev.N, `revisesAcceptedQuoteId`), onay kapıları yeniden işler, yeni linkle müşteri yeniden onaylar; o ana kadar kabul edilen sürüm geçerli kalır, revizyon kabul edilince eskisi `superseded`; imzalı sözleşme varsa her sözleşme için "ek protokol hazırlayın" görevi (`contract_amendment`, mevcut `amend` akışı). Belgeler her zamanki gibi eskir | ✅ |

## v0.5 güncel plan (PRD v0.5)

29.11.2026 PRD v0.5 §20–23 sonrası (§23-17, Görev adım 6). Kongre kaydı / yaka kartı / abstract (S-04) **Faz 2–3**'e, GDS / NDC bilet
kesimi (S-16) **Faz 3**'e ertelendi; IATA'sız / IATA'lı acentada bilet şimdilik tedarikçi kalemi (`iataStatus`).

| Kalem | Önceki tahmin (gel.-hafta) | Güncel | Not |
|---|---|---|---|
| Panel v0.5 çekirdeği | 95–110 | 95–110 | docs/11 |
| S-04 tam kongre | +15–25 | **0** (Faz 2–3) | program modülü (§20.11) v0.5'e alındı: +2 (yapıldı) |
| S-16 GDS bilet | +15–20 | **0** (Faz 3) | IATA sorusu + iş ortağı kalemi (yapıldı) |
| S-19 acenta para birimi | +4–6 | +4–6 (yapıldı) | |
| §20 kurallar A (bölünmüş teklif, TCMB + fark, ceza takvimi, marj rengi, onay, akreditasyon, kontrat, kurumsal müşteri) | — | +8–10 | ayrı mühendis |
| §20 kurallar B (prim, etkinlik sonrası, program, tatil, SSO, mali müşavir) | — | +6–7 (yapıldı) | docs/14 §4, 8–11, 14 |
| Yurt dışı Faz 1 kalanı (§23-7) | — | +6–8 (kod yapıldı) | vergi kurallarının doğrulanması mali müşavir cevaplarına bağlı |
| Panelde zaten sayılan ve §20 ile küçülen işler (otomatik RFQ hatırlatması yok, marj bloğu yok) | — | −3 | |
| **Toplam v0.5** | **≈ 129–161** | **≈ 85–100** | yapılan v0.5-A + kurallar A/B düşülünce kalan ≈ 35–45 |

**Önerilen sıra (kalan iş):**
1. Kurallar A/B'nin pilot verisiyle doğrulanması (TCMB otomatik kur, bölünmüş teklif PDF, prim paneli ilk ay kapanışı) — 2 hafta.
2. Mali müşavir görüşmesi (docs/14 §7 soru listesi) → yurt dışı vergi kurallarının `verified=true` yapılması + Mikro aktarımı — 3 hafta.
3. Mobil mağaza uygulaması (M-1/M-2) + SSO'nun sistem tarayıcısı / derin bağlantıyla mağaza derlemesinde denenmesi — 4–6 hafta.
4. ✅ Yurt dışı Faz 1 kalanı (IBAN/SWIFT, yabancı belge okuma örnekleri, etkinlik yerel saati) — **yapıldı (v0.5-C, migration 028)**; vergi kuralları mali müşavir cevabına kadar taslak.
5. Mikro doğrulaması (S-18) — 1 hafta; haftalık "kapora önce istisnaları" ekranı ✅ **yapıldı (v0.5-C)**.
6. v0.6 hazırlığı: 20.000 kayıt yükü için kişi şablonu + mükerrer birleştirme (docs/14 §15), TR + EN arayüz (L-1) — v0.6.
7. Veri havuzu: yalnız tasarım (docs/14 §16); avukat görüşünden sonra SaaS açılışında.

## Uygulama — PRD v0.5 kurallar B (prim, etkinlik sonrası, kapsam, güvenlik)

Migration `025_v05_rules_b.sql`; sözleşme `packages/shared/src/v05b.ts` (kurallar `V05B_DEFAULT_RULES` → `DEFAULT_RULES`); saf kurallar
`packages/domain/src/{holidays,bonus,event-scope}.ts`; API `routes/v05b.ts`, `services/{bonus,post-event,programme,sso,accountant}.ts`;
arayüz `/prim` (`BonusPage`), proje → Operasyon: Program / Etkinlik sonrası / Kapsam kartları, giriş ekranında "Google / Microsoft ile
giriş" + `/giris/sso`, Kurallar → "Kapsam, takvim ve giriş (v0.5)". Senaryolar V5B-01…V5B-14 (docs/10), e2e 25–26. Cevaplar docs/14.

| # | Uygulama | Durum |
|---|---|---|
| §20.9 | Prim paneli: yalnız yönetici + mali müşavir (API 403 `BONUS_HIDDEN` + RESTRICTIVE RLS), taban tahsil edilmiş gerçekleşen kâr, proje pay oranları (denetimli), Face ID onay → kesin (append-only). `showEstimatedBonus` gizli (`estimatedBonusFeatureAvailable=false`) | ✅ |
| §20.10 | Teşekkür + anket kartı bitiş +1 gün (hızlı onay), özet rapor (foto + check-in + program, AI taslak, yönetici onayı, kilit), harcama özeti (beyaz liste, sızıntı testi), tekrar eden etkinlik hatırlatması (görev + taslak) | ✅ |
| §20.11 | Yabancı tedarikçi (ülke + yabancı vergi no), etkinlik ülkesi, yurt dışı vergi notu kuralları [Doğrulanmalı — mali müşavir], saat saat program + konuşmacı (kaleme bağlı) → program belgesi, IATA sorusu, TR resmi tatilleri + arife yarım günü otomatik | ✅ (yurt dışı kalanı docs/14 §7) |
| §20.13 | SSO Google / Microsoft (OIDC + PKCE, tek kullanımlık kod, mobil derin bağlantı), şifre girişi kuralla, mali müşavir rolü (izin listesi + READ ONLY işlem + her erişim denetimde), ayrılan kişi: tek tıkla kapanış SSO'yu da keser; KVKK 730 gün korunur | ✅ [Doğrulanmalı: mobil eklenti, JWKS] |

## Uygulama — v0.5-C (kalan kod işleri)

Migration `028_v05_outbound_rest.sql`; sözleşme `packages/shared/src/v05c.ts` (kurallar `V05C_DEFAULT_RULES`: `fieldExtraComplianceDefault`
= `warn`, `showAgencyTimeForForeignEvents` = açık); saf kurallar `packages/domain/src/outbound.ts`; API `routes/v05c.ts`, `services/outbound.ts`.
Senaryolar V5C-01…V5C-06 (docs/10), e2e 27.

| # | Uygulama | Durum |
|---|---|---|
| §20.11 banka | IBAN ülkesi → IBAN (ülke uzunluğu + kontrol hanesi; yabancıda SWIFT / alıcı önerilir); diğer ülkeler → SWIFT/BIC + hesap no + banka adı/adresi + alıcı (ya da geçerli bir IBAN). Ödeme talebi eksikte 409 (`SUPPLIER_IBAN_REQUIRED` / `SUPPLIER_BANK_DETAILS_REQUIRED`). Tedarikçiler → "Ülke ve banka bilgisi" | ✅ |
| §20.11 saat | `projects.event_timezone` (boş = ülke varsayılanı, yoksa Europe/Istanbul). Program oturumları yerel saat + ofis saati, program belgesinde "etkinlik yerel saati", operasyon görevleri yerel 10:00, saha paneli "bugün" etkinliğin yerel tarihi; iş süresi (SLA) ofis saatinde | ✅ |
| §20.11 belge | Yabancı teklif / fatura okuma: MwSt / USt / IVA / TVA / BTW / ضريبة, 1.234,56 · 1,234.56 · 1 234,56 · 1'234.50 · Arap-Hint rakamları, DE / ES / FR ay adları, "15 de marzo de 2027"; Claude istemleri; eval setine 6 yabancı örnek | ✅ |
| §20.11 vergi | Yurt dışı vergi kuralları taslak kalır; kapsam, teklif ve finans ekranlarında "Kural doğrulanmadı" notu, hiçbir işlemi engellemez | ✅ [Doğrulanmalı — mali müşavir] |
| plan 5 | Haftalık "kapora önce istisnaları" (`/kapora-istisnalari`, `GET /api/finance/deposit-exceptions`): gerekçe, isteyen, onaylayan, tutar, eksik kapora, proje; haftalık raporda özet satırı | ✅ |
| §20.8 | Müşteri uyum kuralları saha ekstrasında: yasak kalem + kişi başı limit (kabul edilen teklif + ekstralar ÷ kişi) → uyarı (sahada, operasyon listesinde, yönetici kartında / bildiriminde). Kural `enforcement: 'block'` ya da acenta kuralı `block` ise ekstra reddedilir | ✅ |
| para biçimi | Tek yardımcı `lib/format.ts`: özetlerde tam sayı (€16.230), kalem / finans tablolarında 2 hane (€3.600,00) | ✅ |

**[Ürün kararı] (temkinli varsayılanla uygulandı):** (1) saha ekstrasında uyum kuralı varsayılan olarak yalnız uyarır; (2) kişi başı limit =
(kabul edilen teklif genel toplamı + saha ekstraları) ÷ kişi; (3) yabancı IBAN ülkesinde SWIFT/BIC zorunlu değil, önerilir; SWIFT ülkesinde
banka adresi zorunlu; (4) operasyon takvimi görevleri etkinlik yerel saatinde 10:00; (5) bilinmeyen ülkenin saat dilimi Europe/Istanbul
(projede elle seçilir); (6) özet tutarlar ondalıksız (1'in altındaki tutarlar hariç).


## Uygulama — v0.6 K-1 "İş kişisi iletişim verisinin gizliliği" (09.12.2026)

Migration `032_contact_privacy.sql`; sözleşme `packages/shared/src/v06privacy.ts` (kurallar `V06_PRIVACY_DEFAULT_RULES`:
`contactRevealDailyLimit` = 20, `bulkDataAccessMaxDays` = 7 — kural tablosunda, yönetici değiştirir); saf kurallar
`packages/domain/src/contact-privacy.ts` (maskeleme, kör indeks normalizasyonu, görünürlük, sınır); API `services/contact-privacy.ts`,
`routes/privacy.ts`, geri doldurma `db/pii-backfill.ts`; web `components/ContactPrivacy.tsx`, `pages/admin/ContactsPage.tsx`
(`/yonetim/kisiler`), sözlük `i18n/v06privacy.ts`. Senaryolar K1-01…K1-07 (docs/10), e2e 31.

| # | Uygulama | Durum |
|---|---|---|
| Şifreleme | `customers.email / phone / contacts[].email|phone` ve müşteri firması kişileri + bağlantısız kişiler (`contacts.email / phone / mobile / notes`) pgcrypto `pgp_sym_encrypt` (AES-256) ile `*_enc` sütunlarında; anahtar `GUEST_DATA_KEY`'den HMAC ile türetilir (misafir anahtarından ayrı etiket). `customers.contacts` yalnız ad + unvan tutar. `NOT VALID` CHECK kısıtları düz değer yazılmasını engeller; geri doldurma bitince doğrulanır. Tedarikçi kişileri ve `suppliers` şifresiz | ✅ |
| Kör indeks | `pii_bidx text[]` (GIN): normalleştirilmiş e-posta, E.164 telefon ve (ücretsiz posta dışı) e-posta alan adının HMAC-SHA256 ilk 128 biti (`e:` / `p:` / `d:`). Kişi aramasında tam e-posta / telefon, gelen e-posta → müşteri eşleştirme, WhatsApp numarası → müşteri, içe aktarımda mükerrer tespiti bununla çalışır (çözme yok) | ✅ |
| Geri doldurma | `migrate` (yalnız `GUEST_DATA_KEY` verilmişse; sessiz varsayılan anahtar yok) ve worker açılışında: mevcut düz değerler şifrelenir, düz sütunlar boşaltılır (silme değil, UPDATE; denetim izi yazılır ama maskeli) | ✅ |
| Maskeleme | Yönetici dışındaki kullanıcı müşteri / tedarikçi / kişi listelerinde, proje detayında, kısa listede ve karşılaştırmada `a***@firma.com`, `+90 5** *** **12` görür (`piiMasked: true`). Formdan geri gelen maskeli değer kayıtlı değeri ezmez | ✅ |
| Kendi projeleri | Kullanıcının açık / kazanılmış, kapanmamış projeleri (sahibi; sahibiyle aynı D-2 ekip; ekip lideri; projede aktif saha görevlisi) + K-04 ilişki sahibi / yedeği olduğu müşteriler ve bu projelerin RFQ / teklif tedarikçileri maskesiz; "Göster" sayılmaz | ✅ |
| "Göster" | `POST /api/privacy/reveal {kind, id}` tek kaydı açık döndürür; `contact_access_log` (kim, ne, ne zaman; değer yazılmaz; append-only) kaydı; kapsam dışı kayıtta kullanıcı başına günlük sınır (acenta saat dilimi) → 429 `REVEAL_LIMIT_REACHED` | ✅ |
| Dışa aktarım | `GET /api/{contacts|customers|suppliers}/export?format=xlsx|csv` yalnız yönetici veya etkin "toplu veri erişimi" (403 `BULK_ACCESS_REQUIRED`); her dışa aktarım satır sayısıyla kayıtlı; CSV formül enjeksiyonu korumalı. İçe aktarım hatalı satır indirmesi zaten yalnız yönetici (içe aktarımın tamamı yönetici işi; izin bunu açmaz) | ✅ |
| Toplu veri erişimi | `PATCH /api/users/:id {bulkDataAccessUntil}` (P-2 kalıbı: yönetici verir, kullanıcı ayarı); en fazla `bulkDataAccessMaxDays`; geçmiş tarih 400 `GRANT_END_IN_PAST`, uzun 400 `GRANT_TOO_LONG`; verme / geri alma kayıtlı; süre dolunca kendiliğinden kapanır | ✅ |
| Arayüz | Maskeli değerde kopyalama düğmesi yok, "Maskeli" etiketi + "Göster"; açılan değer tek kayıt kutusunda; listelerde toplu seçim yok (yönetici dışı listede metin seçimi kapalı); dışa aktarım düğmesi yalnız izin varken. Kişiler sayfası + yöneticiye erişim kaydı; Kullanıcılar'da "Toplu veri erişimi" sütunu; Kurallar'da "Kişi verisi gizliliği" grubu. **Tarayıcı kopyalamayı gerçekten engelleyemez** (ekran görüntüsü, elle yazma, geliştirici araçları); asıl koruma sunucu tarafındadır (docs/09 K-1) | ✅ |
| Denetim izi | `audit_redact`: `*_enc` ve `pii_bidx` sütunları denetim izine yazılmaz; müşteri satırında e-posta / telefon, müşteri kişisinde e-posta / telefon / cep / not, müşteri ve kişi içe aktarım satırlarında ham satır (`raw / input / natural_key / resolved / issues / dup_target`) çıkarılır | ✅ |
| Yapay zekâ | Hiçbir AI çağrısı müşteri e-postası / telefonunu almaz (kayıtlı-çağrı testi: talep, RFQ / teklif taslakları, "Bu projeye sor"); `recipientName` ve serbest metin zaten takma adlandırılır | ✅ |

**[Ürün kararı] (temkinli varsayılanla uygulandı):** (1) müşteri kişilerinin **adı / unvanı** şifresiz kalır (ad araması ve
benzer ad mükerrer tespiti için) — yalnız iletişim bilgileri şifreli; (2) hiçbir firmaya bağlı olmayan kişiler müşteri gibi
şifrelenir; (3) tedarikçi verisi şifresiz olsa da yönetici dışındakilere listede **maskeli** gösterilir (söz: "çalışan verileri
toplu şekilde izinsiz göremez"); (4) "Göster" sınırı 20 / gün, toplu erişim en çok 7 gün; (5) "kendi projesi" = açık veya
kazanılmış, kapanmamış proje; (6) muhasebeci rolü (salt okunur oturum) "Göster" / dışa aktarım yapamaz (kayıt yazılamadığı için).

**Bilinen sınırlar:** (a) K-1'den önce yazılmış `audit_log` satırlarındaki eski düz değerler, append-only kuralı (ana çatı 3)
gereği temizlenmedi; (b) `import_rows` hazırlık tablosu (yalnız yönetici) ham satırı şifresiz tutar — aktarım işlenince / vazgeçilince
saklama politikası [Ürün kararı]; (c) gelen e-posta metni talep analizi için modele gider (e-posta / telefon takma adlandırılır;
unvansız bir kişi adı geçebilir) — K-1 öncesinden kalan yol; (d) Docker `migrate` konteynerinde uygulama sırları olmadığından
geri doldurmayı worker açılışta yapar.

## Uygulama — v0.6 "Kayıt birleştirme" (10.12.2026)

Veritabanında zaten olan iki kişi / müşteri / tedarikçi kaydının yönetici tarafından birleştirilmesi. Teknik ayrıntı:
[14 → §15a ek](14-v05-muhendislik-cevaplari.md); senaryolar RM-01…RM-10 (docs/10), e2e 32.

**[Ürün kararı] (yorum, temkinli varsayılanla uygulandı — ürün sahibi değiştirebilir):**
1. Birleştirme **yalnız yöneticinin** işidir, yapay zekâ yapamaz (yasak liste + DB guard); her seferinde karşılaştırma + onay ekranı.
2. Müşteri ve tedarikçide "birleştirildi" bir **durum değeri değil** `merged_into` işaretidir (müşteride durum alanı yok; tedarikçinin
   akreditasyon durumu değişmeden kalır, geri almada aynen döner). Kişide mevcut `status = 'merged'` kullanılır.
3. Varsayılan değer kalan kaydınkidir; yalnız boş alanlar doldurulur. **Hassas alanlar** (banka / IBAN / SWIFT, vergi no / dairesi /
   yabancı vergi no, fatura unvanı / adresi) kendiliğinden dolmaz, farklıysa açık seçim zorunlu.
4. **"Açık projeleri de taşı" varsayılan kapalı.** Müşteride açık / kazanılmış, kapanmamış projeler taşınır ve belgeleri eskir;
   tedarikçide "açık proje" yalnız **gönderilmemiş RFQ** olarak yorumlandı (gönderilmiş talep / teklif / sözleşme geçmiştir). Onay
   bekleyen RFQ taslağının alıcı adresi eski kayıttaki gibi kalır — gönderen insan kontrol eder.
5. **Bağlı kişiler varsayılan olarak taşınır** (kapatılabilir); taşıma bir bağlantı değişikliği sayıldığı için geri almayı kapatır.
6. **Geri alma yalnız hiçbir bağlantı taşınmadıysa**; kalan kayda kopyalanan değerler geri alınmaz (yönetici elle düzeltir), denetim izi
   kalır.
7. Geçmiş (kapanmış projeler, belgeler, teklifler, sözleşmeler, ödemeler, kontrat fiyatları, müşteri belgeleri, gelen kutusu, KVKK
   açıklamaları) birleşen kayıtta kalır — tek doğru kaynak (ana çatı 4) korunur.
8. Müşteri kalan kaydında yapılan alan değişikliği, mevcut tetikleyici gereği o müşterinin belgelerini (geçmiş projeler dahil, eski
   davranış) eskitebilir; birleştirme işaret sütunları eskitme tetiklemez.
9. "Ayrı kayıtlar" (yanlış öneri) kalıcı kaydedilir ve öneri bir daha gösterilmez.

**Bilinen sınırlar:** birleşmiş tedarikçi kimliğiyle API üzerinden yeni proje / RFQ açılması engellenmez (arayüz seçicilerde yok;
talep alımı yalnız müşteriyi kalan kayda çözer); karşılaştırma ekranı müşteri ve kişide iki kaydı çözer (erişim kaydına yazılır).

## Ürün sahibi kararı — sunucu uyarı kanalı (11.12.2026)

| Kod | Konu | Karar |
|---|---|---|
| OPS-1 | Sunucu sorun uyarıları (sistem durdu, disk doldu, yedek alınamadı) | **E-posta + WhatsApp**, yalnız acentanın kendi yöneticisine (`ALERT_MAIL_TO`, `ALERT_WHATSAPP_TO`); müşteri/tedarikçiye asla gitmez, kişisel veri içermez. `ALERT_CMD="scripts/alert-send.sh mail,whatsapp"`: iki kanal da denenir, biri başarılıysa uyarı iletilmiş sayılır. WhatsApp, kritik bildirim yedeğiyle aynı Meta onaylı `critical_alert` şablonunu kullanır (ana çatı 6 sistem bildirimi istisnası, 05.12.2026). Meta hesabı açılana kadar yalnız e-posta gider. |

## Ürün sahibi kararları — kurumsal bilet talebi akışı (vaka: docs/18)

| Kod | Konu | Karar |
|---|---|---|
| T-1 (Ç-1) | Yolcuya giden durum mesajları | **Bağlantıda görsün**: yolcu durumu kendi seyahat bağlantısında canlı görür (gönderme yok); tek bildirim acentanın "Kes ve yolcuya gönder" onayına dahil. Ana çatı 6 değişmez |
| T-2 (Ç-2) | Politika içi bilet kesimi | **Her bilet tek dokunuş + Face ID**; birden fazla bilet toplu kartla. Otomatik kesim yok. Ana çatı 5 değişmez |
| T-3 (Ç-3) | Müşteri tarafı kullanıcı | **Hafif "müşteri onaycısı" rolü**: yalnız kendi şirketinin seyahat taleplerini görür/onaylar; acentanın kiracısı içinde, RLS ile (eklemeli) |

## Ürün sahibi kararları — çalışma düzeni ve altyapı (27.12.2026)

| Kod | Konu | Karar |
|---|---|---|
| W-1 | Ana kod | **Başka bir depo var** (Railway test ortamı ve imzalı iOS uygulaması oradan; roadmap 19–20). Bu depo (`ggumusdede/mice-ai-`) ile ayrışma riski var → tek depoda birleştirme planı gerekir [Doğrulanmalı: depo adı, hangisi esas] |
| W-2 | Kalıcı hosting (roadmap 33) | **Kendi sunucumuz**: tek VPS + Docker Compose (`docs/15`, `docs/16`; pgBackRest + sağlık kontrolü doğrudan çalışır) |
| W-3 | AI model seçimi (roadmap 24) | **Denge**: günlük işlerde (taslak, talep çıkarma) hızlı/ucuz model, teklif okuma ve karar özetlerinde güçlü model; görev başına `rules` tablosundan ayarlanır |
| W-4 | Ekip düzeni | **Ayrı dallar + Pull Request**: her geliştirici kendi dalında; ana dala birleştirme PR + otomatik testlerle |
| W-5 | Alan adı / DNS hesabı | `worldmiceclub.com`, e-posta Google Workspace. **Yalnız ürün sahibinde** (GoDaddy); developer'a hesap erişimi verilmez, yalnız sunucu IP'si istenir. Adımlar `docs/19` |
