# 14 — PRD v0.5 Bölüm 23: mühendislik cevapları

Kaynak: [PRD v0.5 §23](prd/PRD-v0.5.md). İşaretler: `[Ürün kararı]` = ürün sahibinin seçeceği / koda temkinli varsayılanla
kural olarak konmuş karar; `[Doğrulanmalı]` = avukat / mali müşavir / tedarikçi teyidi gerekir.
Cevaplar iki mühendis tarafından yazıldı: **kurallar A** (1, 2, 3, 5, 6, 12, 13) ve **kurallar B** (4, 7, 8, 9, 10, 11, 14, 15, 16, 17).

## 1. Bölünmüş teklif
_(kurallar A — uygulandı; senaryolar V5-01, V5-02)_

- **Veri modeli (eklemeli, migration 023):** `quote_parts` (teklif × parça no × para birimi, kendi `fx_rate` ve `fx_policy`), `quote_lines.part_currency`
  (kalemin hangi parçada fiyatlandığı) ve `quote_lines.cost_currency` (tedarikçi teklifinin para birimi). `quotes.currency` korunur: bölünmüş
  teklifte en büyük paydaki para birimi (birincil parça), `quotes.fx_rate` onun kuru. **Tek para birimli teklifte `quote_parts` satırı yoktur** —
  her şey bugünkü gibi çalışır (geriye uyum). Seçim gerekçesi `quotes.currency_selection` (`requested / customer_preferred / dominant_share /
  split / merged`, maliyet payları, eşik).
- **Seçim sırası** (`chooseQuoteCurrency`, seçenek başına `chooseOptionCurrencies`): satışçının açık seçimi → müşteri kartındaki tercih
  (`preferredCurrency`; `null` = tercih yok, yeni müşterilerde varsayılan) → seçeneğin maliyetinin ≥ `quoteCurrencyDominantShare` (0,60) payı →
  aksi halde maliyet para birimi başına bir parça. Katma değer kalemleri seçeneğin birincil parçasına gider. **V5-Q3 (ürün sahibi kararı
  05.12.2026): karar her seçenek için kendi maliyet paylarıyla ayrı verilir** — biri tek para birimi, diğeri bölünmüş olabilir (eski
  "1. seçenek karar verir" kuralı kaldırıldı). `quotes.currency` = tüm seçeneklerin maliyetinde en büyük paya sahip para birimi (başlık);
  başka para biriminde tek olan veya bölünen seçeneğin kalemleri `part_currency` taşır, `quote_parts` bu para birimlerinin kurlarını tutar.
  `currency_selection.options[]` seçenek başına mod / gerekçe / paylar; onay kartında `detail.options[].currency / currencyMode`.
- **Müşteri onay sayfası / PDF:** her kalem kendi para biriminde; seçenek altında para birimi başına ara toplam, KDV, konaklama vergisi ve
  genel toplam. İç P&L ana para biriminde kalır.
- **Birleştirme:** `POST /api/quotes/:id/merge-currency {currency, applyFxBufferSuggestion}` → tek para birimli yeni revizyon (Rev.N+1,
  onay kapısı yeniden); +%3 kur payı **önerisi** (`merged_split`) gösterilir, uygulamak satışçının seçimi, onay kartında görünür.
  Not: birleştirilen para birimi ana para birimiyse kur dönüşümü olmadığından kur payı uygulanamaz (öneri çıkmaz).

## 2. TCMB kuru
_(kurallar A — uygulandı; V5-03, V5-04)_

- **Kaynak:** TCMB `today.xml` / arşiv bülteni, **döviz satış** (`fx_rates.rate_type = 'tcmb_forex_selling'`, mevcut `importTcmbRates`).
  Worker her iş günü `fxAutoImportAfter` (vars. **15:45** İstanbul; TCMB 15:30'da yayımlar) sonrasında bir kez dener (`fxAutoImportEnabled`).
  **Hafta sonu / tatil:** bülten yoktur (404) → kayıt yazılmaz, günde tek deneme işaretlenir; teklif **son yayımlanmış** bülteni kullanır,
  hiçbir zaman gelecek tarihli kuru kullanmaz. TCMB'nin kapsamadığı para birimi / kayıt yoksa iç kur tablosu kullanılır ve kaynak öyle yazılır.
- **Banka farkı:** kur tablosuna değil **teklif kur politikasına** uygulanır: müşteri kuru = TCMB döviz satış × (1 + `fxBankSpread` %1) ×
  (1 + kur payı). Ham TCMB kuru tabloda kalır (raporlar / gerçekleşen kâr ham kuru kullanır). Teklif para birimi = ana para birimi ise fark 0.
  Her teklifte (ve her parçada) kaynak, tarih, kur türü, piyasa kuru, uygulanan fark ve teklif anı kur tablosu (`fxPolicy.rateTable`) kayıtlı.
  `fxBankSpread` kuralını **finans rolü de** değiştirebilir (yalnız bu anahtar; `FINANCE_EDITABLE_RULE_KEYS`), diğer kurallar yöneticide.
- **+%3 öneri:** `quoteFxBufferDefault` = 0 kalır; `quoteFxBufferSuggestion` (0,03) (a) teklif ≠ maliyet para birimi, (b) bölünmüş teklif
  birleştirildi, (c) etkinlik `quoteFxBufferLeadDays` (90) günden uzak ise oluşturucuda öneri ve onay kartında "uygulandı / uygulanmadı".
- **Kur riski acentada:** kabul edilmiş teklifte müşteri X, tedarikçi Y ≠ X ödüyorsa worker teklif anı tablosu ile güncel tabloyu karşılaştırır;
  Y'nin X cinsinden fiyatı `fxRiskAlertThreshold` (%3) üstünde artmışsa kâr yeniden hesaplanır ve yöneticiye kart (`condition_risk`,
  `detail.type='fx_risk'`) açılır; her eşik adımında bir kez.

## 3. Ceza takvimi
_(kurallar A — uygulandı; V5-05, V5-06)_

- **Şema:** `supplier_offers.penalty_schedule` = `{cancellation: [{minDaysBefore, pct}], attrition: {freePct, penaltyPct} | null, note}`;
  durum `penalty_schedule_status`: `none / proposed (AI okudu) / verified (ekip doğruladı) / supplier_form (tedarikçi link formundan)`.
  Takvim teklifin içeriği değil, okunma / doğrulama notudur: değişmezlik tetikleyicisi yalnız bu sütunlara izin verir; DB guard'ı
  doğrulayan kişi olmadan `verified` yazdırmaz. Metin değişmeyen yeni sürüme doğrulanmış takvim taşınır.
- **Kaynak:** link formunda isteğe bağlı (katlanmış) kademe tablosu; form kullanılmazsa `cancellation_terms` / `attrition_terms` metninden
  `extractPenaltySchedule` (mock: kural tabanlı; Claude: JSON şema + sezgisel karşılaştırma ile güven) **öneri** üretir. Doğrulama ekranı:
  Teklifler sekmesi → "İptal / attrition takvimi" (kademeler düzenlenir, "Doğrula ve kaydet"). **Doğrulanmamış takvimden ceza hesaplanmaz**
  (satır "doğrulanmamış" olarak listelenir).
- **Hesap:** iptal → etkinliğe kalan gün için `minDaysBefore ≤ gün` olan en büyük kademe × kabul edilen seçenekteki tedarikçi maliyeti;
  kişi düşüşü → (düşen − serbest pay) / ilk adet × maliyet × ceza %. **V5-Q4 (05.12.2026): yansıtma önerisi yok** — kart yalnız hesaplanan
  tedarikçi cezasını gösterir (`detail.supplierPenaltyTotal`), müşteriye yansıtılacak tutarı yönetici kartta yazar (`edits.amount` zorunlu,
  `CHARGE_AMOUNT_REQUIRED`; 0 ise gerekçe zorunlu, `REASON_REQUIRED` — `validateCustomerPenaltyCharge`). `penaltyPassThroughMarkup` kuralı
  kaldırıldı. Kazanılmış projede kişi sayısı düşünce kart otomatik; iptalde teklif kartındaki "Müşteri iptal etti".
  Karar yöneticinin (`condition_risk`, `detail.type='cancellation_penalty'`): onay (yazılan tutar) → ekip görevi, ret → yansıtılmaz.
  Müşteri teklifinde iptal maddesi yoksa kart bunu açıkça yazar. Allotment altyapısı korunur.

## 4. Prim paneli (kurallar B — uygulandı)

**Görünürlük — üç katman.**
1. API: `/api/bonus/*` yalnız `admin` (acenta sahibi / yönetici) ve `accountant` (mali müşavir, salt okuma). Diğer her rol —
   primi alacak kişi dahil — `403 BONUS_HIDDEN` (senaryo V5B-01, her rol tek tek).
2. Veritabanı: `bonus_rules`, `project_bonus_shares`, `bonus_awards` tablolarında standart kiracı politikasının üstüne **RESTRICTIVE**
   RLS politikaları (migration 025): okuma `app_user_role() IN ('admin','accountant')`, yazma yalnız `admin`; sistem işleri (worker)
   etkilenmez. Bir servis hatası bile başka role satır döndüremez (V5B-01 doğrudan `mice_app` bağlantısıyla doğrular).
3. Arayüz: "Prim" menüsü yalnız bu iki rolde (`/prim`).

**Taban:** tahsil edilmiş gerçekleşen kâr = gerçekleşen kâr (kanıtlı kurlarla, `realized-fx`, projenin ana para biriminde) ×
tahsilat oranı (tahsil edilen müşteri faturası ÷ kesilen müşteri faturası, 0–1). Zarar veya tahsilat yoksa taban 0; prim asla
eksi değildir. Kural: oran (%), isteğe bağlı asgari proje kârı. Kişi payı: `taban × oran × pay%`.

**Akış.** Yönetici kuralı tanımlar (sürümlü — yeni kural eskisini pasifler, silme yok) → proje açılışında kişilerin pay oranını
girer (toplam ≤ %100; değişiklik serbest, her değişiklik `audit_log`'da) → proje kazanılıp tahsilat geldikçe panel hak edişi
gösterir → yönetici aynı panelden kişi bazında **Face ID ile onaylar** (para taahhüdü, ana çatı 5) ya da gerekçeyle "prim verme"
der. **Onay kesindir:** `bonus_awards` yalnız eklenir (UPDATE tetikleyiciyle, DELETE standart politikayla yasak), kişi × proje
başına tek onay (kısmi benzersiz indeks), onay anındaki taban / pay / oran / tutar satırda dondurulur; sonradan pay değişse de
onaylı tutar değişmez (V5B-02). "Prim verme" kararı kalıcı kayıttır ama yönetici sonra yine onaylayabilir [Ürün kararı].

**`showEstimatedBonus` (S-11) — SaaS'ta kalsın mı?** Öneri: **kod kalsın, varsayılan gizli.** Yeni kural
`estimatedBonusFeatureAvailable` (vars. `false`): kapalıyken ayar Kurallar ekranında görünmez ve `showEstimatedBonus=true` olsa bile
kimse tahmini prim görmez (V5B-01). Başka bir acenta isterse platform bu anahtarı o kiracı için açar.
Teknik maliyet: **korumak ≈ 0,5 gün/yıl** (tek fonksiyon + 1 test; prim panelinin tabanıyla aynı formül kullanılacak şekilde
hizalanması ≈ 1 gün). **Kaldırmak ≈ 1 gün** (kural anahtarı, servis dalı, arayüz, test, doküman) ve ileride geri istenirse yeniden
yazım. Risk: açık kiracıda satışçı tahmini görür — ürün sahibinin "kimse göremez" kararı yalnız bu acenta için geçerli olduğundan
[Ürün kararı: SaaS'ta varsayılan kapalı + platform açar] olarak işaretlendi.

Satışçı kendi hazırladığı projenin **kârını** görmeye devam eder (prim değil; saha rolü hariç) — V5B-01.

## 5. Marj renk eşikleri
_(kurallar A — uygulandı; S3-02, S3-03, G-03, e2e 06)_

- Kurallar: `targetMarkup` 0,15 ve `markupBands {lightYellow: 0,10, yellow: 0,05}` → ≥ hedef yeşil · ≥ açık sarı · ≥ sarı · altı kırmızı;
  proje (seçenek) toplam markup'ı (Kâr ÷ Alış), marj (Kâr ÷ Satış) ayrı gösterilir; bant 0,01 puan yuvarlanmış markup üzerinden.
- **Blok yok:** `below_target_margin` blok mantığı kaldırıldı, yerine bloklamayan `below_target_markup`. Hedef altında gerekçe zorunlu:
  `markupReason` (eski `marginOverrideReason` takma ad) yoksa 400 `MARKUP_REASON_REQUIRED`; arayüzde gerekçe yazılmadan "Teklifi doğrula" pasif.
  `margin_override` kartı artık açılmaz (eski açık kartlar için etki korunur); renk + gerekçe teklif onay kartında. Kanal avantaj tablosu bilgi:
  satır varsayılan markup'ı `targetMarkup`, kademe önerisi "Öneri" olarak gösterilir. `targetMarginMin` kuralı kullanımdan kalktı (eski kural
  önerileri için duruyor). Testler: domain `quote-validation`, API S3-02/03/04/05, G-03, Q9-01, quotes.test; e2e steps0-5 4b ve 06.

## 6. Akreditasyon alanları
_(kurallar A — uygulandı; V5-09, V5-14)_

- `suppliers`: `tax_office`, `invoice_title`, `invoice_address`, `iban`, `contact_phone`, `contact_email`, `signatory_name`, `signatory_title`
  (+ mevcut `tax_number`, `contact_name`). Eksikler **yalnız uyarı** (`accreditationWarnings`, Tedarikçiler → "Akreditasyon bilgileri");
  yurt dışı tedarikçide (kurallar B `supplierTaxIdRequirement`) VKN / vergi dairesi yerine yabancı vergi no aranır. IBAN girilirse
  ISO 13616 mod-97 + TR 26 karakter kontrolü (400 `INVALID_IBAN`), boşluksuz büyük harf saklanır. Akreditasyon kararı yine yalnız yönetici.
- **Ödeme talebi:** tedarikçide geçerli IBAN yoksa 409 `SUPPLIER_IBAN_REQUIRED` (açık mesajla kart yolu).
- **İlk yükleme şablonu:** Tedarikçiler sayfasına Vergi dairesi, Fatura unvanı, Fatura adresi, IBAN, Muhatap telefonu / e-postası,
  İmza yetkilisi sütunları; geçersiz IBAN satır uyarısı ve boş aktarım.

## 7. Yurt dışı (outbound) Faz 1 (kurallar B)

**Uygulanan (bu turda):** tedarikçide `country` (ISO-2, vars. TR) + `foreign_tax_id` (yabancı vergi no; TR VKN aranmaz —
`supplierTaxIdRequirement`), projede `event_country`; çoklu döviz zaten var (teklif / fatura / ödeme her para biriminde, ana para
birimine kanıtlı kurla). Yurt dışı vergilendirme **kural tablosunda** (`foreignServiceTaxRules`, 3 taslak kural, hepsi
`verified=false`, `[Doğrulanmalı — mali müşavir]`); sistem bu kurallarla fatura kesmez, projede "Kapsam" kartında bilgi notu gösterir.
Akreditasyon uyarı alanları (kurallar A) yabancı tedarikçide VKN yerine yabancı vergi numarasını aramalı — `supplierTaxIdRequirement`
bu iş için dışa açıldı.

**Kalan iş ve süre tahmini (geliştirici-haftası):** yabancı IBAN / SWIFT ve muhabir banka masrafı alanları 1; ülke bazlı belge
gereksinimi (yabancı fatura, KDV iadesi belgeleri) ve dosya eki kontrolü 1; mali müşavirden gelen kuralların fatura taslağına ve
Mikro aktarımına yansıması (hesap kodları, KDV istisna kodu) 2–3; yurt dışı otel / DMC teklif okuma örnekleri (EN/DE PDF) ve
doğruluk ölçümü 1–2; saat dilimi (etkinlik yerel saati) program ve operasyon takviminde 1. **Toplam ≈ 6–8 hafta**, mali müşavir
cevaplarına bağlı.

**Mali müşavire sorulacaklar:**
1. Yurt dışında ifa edilen organizasyon hizmetinde acentanın müşteriye kestiği faturada KDV: tamamı istisna mı (KDVK 11/1-a hizmet
   ihracı şartları — müşteri TR'de olduğu için genelde sağlanmaz), yoksa yurt dışı kısım KDV dışı (md. 6/b) mı? Matrah ayrımı nasıl
   gösterilmeli?
2. Acenta "aracı" mı "organizatör" mü? Komisyon modelinde KDV matrahı yalnız komisyon mu (KDVK md. 23/e ve turizm acentası
   uygulaması), paket satışta tamamı mı?
3. Yabancı tedarikçiden (otel, DMC, transfer) alınan ve yurt dışında yararlanılan hizmet: Türkiye'de sorumlu sıfatıyla KDV doğar mı?
   (Bizim taslak: doğmaz.) Yurt içinde yararlanılan yabancı hizmet (ör. yabancı konuşmacı / yazılım): 2 No.lu KDV + stopaj oranları?
4. Yabancı konuşmacıya ödenen ücret: serbest meslek stopajı, çifte vergilendirme anlaşması, mukimlik belgesi gereksinimi?
5. Yabancı para faturaların değerlemesi ve kur farkı: fatura tarihi kuru mu, ödeme tarihi kuru mu (VUK 280), hangi TCMB kuru?
6. Yurt dışı otelden alınan konaklama vergisi / şehir vergisi: maliyet mi, müşteriye ayrı satır mı?
7. Yabancı faturanın e-Fatura / e-Arşiv karşılığı: kayıt için hangi belge yeterli, tercüme gerekir mi?
8. Müşteriden döviz tahsilat ve yabancı tedarikçiye döviz ödeme: banka masrafı, kur farkı ve muhabir masrafı hangi hesaplara?
9. Kapora / ön ödemeler (yurt dışına avans): avans hesabı, KDV doğuş anı?
10. Mikro muhasebe programında yurt dışı satış / alış için kullanılacak hesap planı ve istisna kodları.

## 8. Program modülü (kurallar B — uygulandı)

**Model** (migration 025): `program_sessions` (gün, başlangıç / bitiş saati, başlık, salon, açıklama, `person_ids`, durum
aktif / iptal — silme yok) ve `program_people` (ad, rol: konuşmacı / moderatör / sunucu / diğer, kurum, unvan, `travel_item_id`,
`accommodation_item_id` → projenin hizmet kalemleri; kiracı-kapsamlı FK). Konuşmacının ulaşım ve konaklaması mevcut kalem / teklif /
sözleşme / finans akışından geçer (ayrı bir maliyet modeli yok); kişi bağlanmamışsa programda "ulaşım / konaklama bağlı değil" uyarısı.
Konuşmacının iletişim bilgisi tutulmaz (KVKK: gereksiz kişisel veri yok); gerekiyorsa v0.6'da şifreli alanla.
**Uyarılar** (`programWarnings`, engellemez): aynı salonda çakışan oturum, aynı kişinin aynı saatte iki oturumu, etkinlik tarihleri
dışındaki oturum, lojistiği bağlı olmayan konuşmacı.
**Belge:** mevcut `program` belgesi artık "Saat saat akış" tablolarını (oturum + salon + konuşmacı) veriden üretir, eski gün-gün hizmet
tabloları altta kalır; her oturum / kişi değişikliği DB tetikleyicisiyle belgeyi `stale` yapar (ana çatı 4) — V5B-09, e2e 26.
**Sonra (Faz 2–3, kongre):** paralel salon ızgarası, abstract → oturum ataması, yaka kartı, katılımcı kayıt (S-04 ertelendi).

## 9. Etkinlik sonrası (kurallar B — uygulandı)

- **Anket zamanlaması:** `postEventSurveyDelayDays` (vars. 1). Worker etkinliğin **bitiş tarihinden** (yoksa başlangıç) +N gün
  sonra (Istanbul yerel günü) kazanılmış / kapanmış projede bir kez: anket kaydı + teşekkür taslağı (anket linkiyle) + **hızlı onay
  kartı** ("Teşekkürü gönder") açar; otomatik gönderim yok (ana çatı 6). Projede `post_event_thanks_at` ile tekrar önlenir.
  Kapanış artık ikinci anket açmaz (`survey_already_sent`); kart hiç açılmamışsa kapanış eskisi gibi anket üretir (V5B-05).
- **Özet rapor:** saha / operasyon fotoğraf yükler (`event_photos`, JPEG/PNG/WebP ≤ 8 MB, `data` denetim kaydına kopyalanmaz),
  misafir "Geldi" (check-in, `guests.checked_in_at`), gerçekleşen program (iptal edilmeyen oturumlar) → yapay zekâ taslak derler —
  modele **yalnız sayılar ve oturum başlıkları** gider (misafir adı / fotoğraf açıklaması gitmez, V5B-08 kontrol eder); yönetici
  onaylar, onaylı rapor DB tetikleyicisiyle kilitli, yeniden derleme yeni sürüm açar.
- **Harcama özeti — sızıntı engeli:** `toCustomerSpendSummary` **beyaz liste serileştirici** (anahtar anahtar kurulur; yalnız bütçe,
  kabul edilen teklifin satış tutarı, gerçekleşen müşteri faturası, müşteri onaylı ekstralar). Çıkışta `leakedKeys` kontrolü:
  beyaz liste dışı veya `cost|profit|margin|markup|purchase|commission|supplier|alış|kâr|fx` içeren her anahtar hata atar — biri
  yanlışlıkla beyaz listeye "profit" eklese bile. Testler: domain (anahtar desenleri) + API (V5B-06: gerçek cevap ve kasıtlı enjekte
  edilmiş `costEur`/`margin` alanları). Saha rolü özeti göremez. "Müşteriye gönder" = aynı satış-only metinle hızlı onay kartı.
- **Tekrar eden etkinlik:** projede `recurring` + `recurrence_months` (1–60). Worker bir sonraki dönem başlangıcından
  `recurringEventReminderMonths` (vars. 4; PRD "3–4 ay" → temkinli üst sınır [Ürün kararı]) ay önce ekibe görev + müşteriye taslak
  (hızlı onay) açar; dönem başına bir kez (`recurring_reminded_for`) — V5B-07.

## 10. SSO (kurallar B — uygulandı)

OpenID Connect, yetkilendirme kodu + PKCE (`services/sso.ts`). Mevcut posta OAuth altyapısının istemci kimlikleri yeniden
kullanılır (`SSO_*` yoksa `OAUTH_GOOGLE_* / OAUTH_MICROSOFT_*`); kapsam yalnız `openid email profile`.
- **Hesap eşleme:** IdP'nin **doğrulanmış** e-postası (Google `email_verified`; Microsoft `email`/UPN, kişisel MS kiracısı reddedilir)
  mevcut aktif kullanıcıya bağlanır; SSO kullanıcı **yaratmaz** (davet yöneticide). Kurumsal hesap kontrolü S-09 ile aynı kural
  (`corporateMailDomains` / giriş alan adı; kişi istisnası yöneticide). Acenta kuralı `ssoProviders` hangi sağlayıcının açık olduğunu
  belirler.
- **Oturum:** geri dönüşte URL'de oturum anahtarı değil, 60 sn'lik **tek kullanımlık kod** (yalnız özeti saklanır); istemci kendi
  PKCE doğrulayıcısıyla `POST /api/auth/sso/exchange` → normal JWT (aynı 8 saat, aynı `token_version` iptali). Ayrılan kişide
  (`active=false`) hem yeni giriş hem bekleyen kod reddedilir (V5B-14).
- **Şifre ile giriş** acenta kuralıyla açık kalır (`passwordLoginEnabled`, vars. açık); kapatılırsa çalışanlar SSO kullanır,
  **yönetici şifreyle girebilir** (IdP kesintisinde kilitlenmemek için) [Ürün kararı].
- **WebAuthn / cihaz anahtarı:** değişmedi. SSO yalnız kimlik doğrular; para / sözleşme / teklif onayında Face ID step-up aynen
  (bir IdP oturumu biyometrinin yerini tutmaz). Yeni cihaz kaydı şifreyle yeniden doğrulamayı ister — yalnız SSO kullanan bir kişi
  için "IdP ile yeniden doğrulama" v0.6'ya not edildi.
- **Mobil uygulama (Capacitor):** gömülü WebView'da IdP girişi yapılmaz (Google engeller, oltalamaya açık). Sistem tarayıcısı
  (iOS `ASWebAuthenticationSession`, Android Custom Tabs) `…/start?client=mobile&challenge=…` açar; geri dönüş
  `worldmiceclub://auth/sso?code=…` derin bağlantısıyla uygulamaya gelir, uygulama kendi doğrulayıcısıyla kodu değiştirir (V5B-12).
  [Doğrulanmalı] Uygulama tarafındaki eklenti seçimi (`@capacitor/browser` + App URL listener) mağaza derlemesinde denenecek.
- ID token imzası: token, IdP'nin token uç noktasından sunucudan sunucuya TLS ile alındığı için OIDC Core §3.1.3.7(6) gereği imza
  doğrulaması yerine TLS doğrulaması kullanılır; `iss`, `aud`, `exp`, `nonce` kontrol edilir. [Doğrulanmalı: güvenlik incelemesi —
  JWKS imza doğrulaması ek savunma olarak eklenebilir, ≈ 1 gün.]

## 11. Mali müşavir rolü (kurallar B — uygulandı)

Yeni rol `accountant` (users rol kısıtı genişletildi). Salt okuma üç katmanda:
1. **Görünürlük (izin listesi):** kök `onRequest` kancası (`services/accountant.ts`) — yalnız GET: finans kayıtları / banka /
   komisyon / Mikro aktarımı, proje listesi + projenin gerçekleşen kuru + harcama özeti, kurlar, prim paneli, kurallar ve ayarlar
   (okuma). Kapsam dışı her GET `403 ACCOUNTANT_SCOPE` (misafir listesi, karar kutusu, proje ayrıntısı, kullanıcılar, denetim kaydı
   dahil), her yazma `403 ACCOUNTANT_READ_ONLY`; tek istisna kendi şifresini değiştirmek.
2. **Veritabanı:** rolün istek işlemi `SET TRANSACTION READ ONLY` ile açılır (`withUserCtx`) — bugün ya da ileride hiçbir kod yolu
   bu rolle yazamaz; Postgres `25006` → 403 (V5B-04). Prim tablolarındaki RESTRICTIVE politikalar rolü okumaya izin verir, yazmaya vermez.
3. **Denetim:** her istek (izinli `read`, reddedilen `denied`) `audit_log`'a `entity='access'` satırı yazar — **ayrı işlemde**
   (`log_access` SECURITY DEFINER), böylece reddedilen ve geri alınan isteğin izi de kalır (V5B-03).
Arayüz: rol "Mali müşavir (salt okuma)", açılış sayfası Finans, menüde yalnız Finans + Prim; prim panelinde "Salt okuma" notu,
onay düğmesi yok (e2e 25). RLS kiracı izolasyonu değişmedi; rol kiracı içindedir (birden çok acentaya bakan müşavir v0.6+:
kiracı başına ayrı kullanıcı) [Ürün kararı].

## 12. Kurumsal müşteri
_(kurallar A — uygulandı; V5-11, V5-12, V5-13)_

- **PO:** müşteri kuralı `poRequired` → kabul edilmiş teklifte PO numarası yoksa müşteri fatura taslağı 409 `PO_REQUIRED`.
- **Belgeler:** `customer_documents` (tür: etik / NDA / vergi levhası / diğer, son geçerlilik, arşiv — silinmez). Worker
  `customerDocumentWarningDays` (30) kala "yakında doluyor", sonra "süresi doldu" uyarı kartı (aşama başına bir kez, satış ekibine).
- **Vade:** müşteri kuralı `paymentTermDays` (30 / 60 / 90) → vadesi verilmeyen müşteri faturasına vade. Gecikmede kademeli hatırlatma:
  `collectionReminderAfterDays` sonra ekip (finans) kartı, `collectionReminderAdminAfterDays` (15) sonra yönetici kartı; ikisi de hızlı onaylı
  taslak, otomatik gönderim yok.
- **Uyum kuralları:** müşteri kuralı `complianceRules` (kişi başı limit, yasak kalem anahtar kelimesi, not) — satışçı da ekleyebilir (diğer
  müşteri kuralları yönetici). Teklifte ve onay kartında uyarı (blok değil). [Ürün kararı] operasyonda (saha ekstrası) anahtar kelime denetimi
  domain'de hazır (`keywordViolations`), saha ekranına bağlanması v0.5-B işleriyle.

## 13. Kontrat fiyatı
_(kurallar A — uygulandı; V5-10)_

- docs/12 K-11'deki "kanal / geçmiş yoksa fiyat sınıfını kontrat belirler" davranışı **korunmadı**: kontrat fiyatı artık yalnız bütçe
  öngörüsü ve referanstır (`contractBenchmark` + risk satırı "fiyat sınıfını belirlemez — otelden teyit alın"); fiyat sınıfı bilinmiyorsa
  "bilmiyorum" kalır. RFQ e-postasına ve tedarikçi portalına "Kontrat fiyatımız: X (oda tipi / pansiyon) — bu tarihler için geçerli mi?" satırı
  eklenir; RFQ atlanmaz.
- **Yıllık hacim:** `supplier_volume_targets` (yıl, hedef oda-gece / ciro); gerçekleşen = o yıl kabul edilen tekliflerdeki tedarikçi kalemleri
  (oda-gece, alış). Pazarlık taslağında "hacim" argümanı seçilince "2027 yılında sizinle X oda-gece … çalıştık (hedefimiz Y)" cümlesi eklenir.

## 14. Resmi tatil kaynağı (kurallar B — uygulandı)

- **Sabit günler** kanundan hesaplanır (2429 sayılı Kanun: 1 Ocak, 23 Nisan, 1 Mayıs, 19 Mayıs, 15 Temmuz, 30 Ağustos, 28 Ekim
  öğleden sonra, 29 Ekim).
- **Dini bayramlar** (Ramazan arife + 3 gün, Kurban arife + 4 gün): güvenilir kaynak **Diyanet İşleri Başkanlığı Hicri takvimi**;
  tarihler kodda bakımı yapılan bir tabloda (`RELIGIOUS_TABLE`, 2024–2027). Tabloda olmayan yıl için çalışma anı ICU'sunun
  Ümmü'l-Kura takvimiyle **hesaplanır** (`source: 'computed'`) — 2024–2027'de Diyanet ile birebir örtüştü (test), ama bir gün
  sapabilir; arayüz hesaplanan günleri "kontrol edin" diye işaretler. Diyanet yeni yılı yayımlayınca tabloya bir satır eklenir
  (yılda bir, 5 dk + test). Dış servis / ağ çağrısı yok (resmi bir makine-okunur kamu API'si yok; üçüncü taraf takvim servisleri
  [Doğrulanmalı] ve kesinti riski).
- **Arife yarım günü:** mesai `halfDayEnd`'de (vars. 13:00) biter; iş günü sayılır ama kısadır. Tüm iş zamanı fonksiyonları
  (`businessMinutesBetween`, `addBusinessMinutes`, `addBusinessDays`, `withinBusinessHours` → SLA, opsiyon günü, eskalasyon, nöbet)
  bunu uygular (domain testleri).
- **Her yıl otomatik:** hesaplanır, saklanmaz — `loadRules` takvime `autoHolidays` + `halfDays` ekler (5 yıllık pencere); yöneticinin
  eklediği günler `businessHours.holidays`'te kalır ve hesaplanan günler asla geri yazılmaz (V5B-11). Kural `autoTurkishHolidays`
  (vars. açık) ile kapatılabilir.

## 15. 20.000 kayıtlık veri yükü (v0.6) — değerlendirme (kurallar B)

**Mevcut altyapı (docs/12 D-3, `initial-import`):** CSV / XLSX → satır satır doğrulama + insan incelemesi → tek işlemde commit,
her kayıtta `import_batch_id`. Varlıklar: tedarikçi, müşteri, proje, hizmet satırı, fiyat noktası, kanal fiyatı. Dosya başına
`MAX_IMPORT_ROWS = 5000`, dosya içi mükerrer anahtarı (VKN, yoksa normalize ad + şehir), canlı veriye karşı mükerrer kontrolü.
**Yeterlilik:** 20.000 kayıt 4–6 dosya / parti ile işler; ama
1. **Kişi (irtibat) varlığı yok** — firma / tesis kişileri bugün tedarikçi / müşteri kartında alan veya JSON listesi. Kişi için ayrı
   şablon + eşleme gerekir (≈ 1 hafta). Kişi verisi KVKK kapsamında: kaynak ve aydınlatma kaydı (hangi rıza / meşru menfaat) satırda
   tutulmalı [Doğrulanmalı: avukat].
2. **Tek işlem commit** 5.000 satırda sorun değil; 20.000'de dosyaları ayrı partilerle yüklemek (veya parti içi 1.000'lik alt
   işlemler + yeniden başlatılabilir commit) önerilir (≈ 2–3 gün).
3. **İnceleme ekranı** 5.000 satırda yavaşlar: yalnız sorunlu / şüpheli satırların sayfalı listesi + "kalanları onayla" (≈ 3 gün).

**Temizleme ve mükerrer birleştirme önerisi (≈ 3–4 hafta toplam):**
- Normalize: Türkçe büyük/küçük harf, unvan ekleri (A.Ş., Ltd. Şti., Otel, Hotel), boşluk / noktalama, telefon E.164, e-posta küçük
  harf, şehir / ilçe sözlüğü, VKN sağlama haneli doğrulama.
- Eşleşme sırası: VKN → e-posta alan adı + ad benzerliği (trigram ≥ 0,85, `pg_trgm`) → telefon → ad + şehir. Kesin eşleşmeler otomatik
  "aynı kayıt" önerisi, belirsizler (0,7–0,85) inceleme kuyruğu; **birleştirme insan kararı** (silme yok: kaybeden kayıt `merged_into`
  ile pasif, ilişkiler kazanana taşınır, `audit_log`'da iz).
- Yapay zekâ yalnız serbest metni ayrıştırma (ör. "Otel X – Satış Md. Ayşe 0532…") ve eşleşme gerekçesi önerir; kişi verisi modele
  maskelenmiş gider (ana çatı 9 ruhu, `Pseudonymizer`).
- Kalite raporu: eksik IBAN / vergi no / e-posta, mükerrer şüphesi sayıları; yükleme sonrası akreditasyon uyarıları (kurallar A).

## 15a. Kuruluş veri yükü — uygulanan (v0.6 hazırlık, PRD v0.5 §23 Q15, docs/12 madde 6)

§15'teki değerlendirmenin ilk parçası uygulandı; ilk veri yükü altyapısı (Yönetim → Veri aktarımı) artık kendi acentamızın
≈ 20.000 kayıtlık kuruluş yüküne (tedarikçi / tesis, müşteri firma, kişi) hazır.

**Şablonlar (Türkçe başlıklı XLSX / CSV):**
- **Kişiler** (yeni, `contacts`): Ad soyad*, Görev, Firma / tesis, Firma VKN, Firma türü (tedarikçi / müşteri), E-posta, Telefon,
  Cep telefonu, Şehir, Not, Kaynak, Hukuki dayanak (meşru menfaat / açık rıza / sözleşme / alenileştirme; boşsa meşru menfaat —
  [Doğrulanmalı: avukat]). Kişi, bu aktarımdaki veya sistemdeki tedarikçiye / müşteriye bağlanır; bulunamazsa firma adıyla bağlantısız
  aktarılır (uyarı).
- **Firma = Müşteriler şablonu** (eklemeli sütunlar): Şehir, Firma telefonu, Firma e-postası, Web sitesi. Eski başlıklar aynı anlamda
  okunur ("Telefon" hâlâ yetkili telefonu).
- **Tesis / mekân = Tedarikçiler şablonu** (hizmet türü konaklama / salon, kapasite, oda sayısı) — ayrı şablon açılmadı (ürün sahibinin
  "karmaşık yapı yok" ilkesi). [Ürün kararı: ayrı "Tesisler" şablonu istenirse eklenir.]

**Normalleştirme (`packages/domain/src/import-dedup.ts`):** Türkçe büyük / küçük harf (İ/ı), firma adı ekleri (A.Ş., Ltd. Şti.,
San. ve Tic., Turizm, Otel / Hotel …) atılmış eşleşme anahtarı, kişi adında unvan (Dr., Sn. …) ve sıra bağımsızlığı, e-posta küçük
harf (`mailto:` / görünen ad temizlenir), telefon **E.164** (varsayılan +90; 0532…, 0090…, +44…, dahili atılır), VKN / TCKN sağlama
hanesi (tutmazsa yalnız bilgi notu — eski sistemlerdeki elle yazılmış numaralar insan kararıyla düzeltilir).

**Mükerrer önerisi — birleştir / ayrı tut (sessiz birleştirme yok):**
- Dosya içinde (her satır yalnız kendinden **önceki** satırlara benzetilir; ilk satır asıl kayıttır) ve canlı kayıtlara karşı.
- Firma: aynı VKN → kesin; **farklı VKN → asla mükerrer değil**; aynı ad + şehir → kesin; benzer ad (trigram ≥ 0,85) veya ≥ 0,7 +
  ikinci işaret (telefon, e-posta, alan adı, aynı şehir) → olası; başka şehirde benzer ad tek başına önerilmez (zincir otel).
  Kişi: aynı e-posta → kesin; aynı ad + aynı firma → kesin; ortak santral telefonu tek başına eşleşme sayılmaz.
- Canlı **tek** kayıtla kesin eşleşme "birleştir" olarak önerilir (eski "mevcut kayda bağlanır" davranışı; satırda görünür, "Ayrı tut"
  ile değiştirilebilir, satır yine insan onayı ister). Diğer her öneri **karar bekler**: satır onaylanamaz (409
  `DUPLICATE_DECISION_NEEDED`), toplu onay atlar, aktarım bloklanır (409 `DUPLICATES_UNDECIDED`). "Kesin eşleşmelerin hepsini
  birleştir" tek tıkla ama yine insan eylemidir; olası eşleşmeler toplu birleştirilmez.
- Birleştir: yeni kayıt açılmaz; hayatta kalan kaydın yalnız **boş** alanları dosyadan tamamlanır (hiçbir değer ezilmez; fatura / IBAN /
  VKN alanları akreditasyon akışında kalır). Satır `committed_action = 'merged'`. Silme yok; kişi tablosunda birleşen kayıt
  `status = 'merged'` + `merged_into` + kim / ne zaman (CHECK ile zorunlu). Her karar `import_rows.dup_*` alanında, denetim kaydında.

**Hacim (20.000 satır):** dosya başına en fazla 25.000 satır; staging, doğrulama yazımı ve aktarım 1.000 satırlık çok satırlı
INSERT / UPDATE ile, `withTenant` içinde tek işlemde; eşleştirme hash indeksleri + blok başına en fazla 400 bulanık karşılaştırma.
Yerel ölçüm (API testi): 20.000 kişi yükle + doğrula ≈ 11 sn, yükle → karar → onay → aktar ≈ 40 sn (< 60 sn hedefi).
- **Kuru çalıştırma (ön izleme):** her doğrulamada özet `preview` = yeni / birleşecek / mükerrer kararı bekleyen / hatalı / reddedilen
  (varlık bazında da). Ekranda "Aktarırsanız ne olur?".
- **Hatalı satırlar indirilir** (`GET …/errors?format=xlsx|csv`): özgün sütunlar + "Hata açıklaması"; düzeltilip yeni aktarımda
  yüklenir (doğru satırlar mevcut aktarımla gider).
- **Yeniden çalıştırma:** aktarım atomik (yarıda kalırsa hiçbir şey yazılmaz, "Aktar" yeniden güvenle basılır); aynı dosya ikinci kez
  409 `DUPLICATE_FILE`; aynı satırlar yeni bir dosyada canlı kayıtlarla kesin eşleşir ve "birleştir" önerilir (yeni kayıt açılmaz).
- Büyük aktarımda arayüz satırları sayfa sayfa alır (`GET …/rows`, önce hatalar), değişiklik uçları `?rows=none` ile yalnız özet döner.

**KVKK:** kişiler iş bağlantısıdır (misafir değil): etkinlik / oda verisi yok, modele gönderilmez; mevcut iş bağlantısı alanları gibi
(tedarikçi yetkilisi, müşteri `contacts`) düz sütunlarda, kiracı izolasyonlu (FORCE RLS) ve denetimli saklanır; her satırda kaynak +
hukuki dayanak. Misafir PII şifrelemesi (`guests`) değişmedi. [Doğrulanmalı: avukat — iş bağlantısı kişi verisinin silme / anonimleştirme
talebinde append-only denetim kaydındaki kopyalar; staging satırlarının saklama süresi.]

**Açık:** ~~canlı kayıtların kendi aralarında birleştirilmesi~~ → aşağıdaki ek (v0.6) ile uygulandı; kişi kartı ekranı ⛔; kişi listesi / arama API'si ⛔; yapay zekâ ile serbest metin ayrıştırma (§15) ⛔.

### 15a — ek: veritabanındaki iki kaydı birleştirme (v0.6, docs/12 "Kayıt birleştirme")

İçe aktarımdaki birleştirmenin canlı kayıtlar için karşılığı. Kişi, müşteri ve tedarikçi kayıtları için; **yalnız yönetici (insan)**,
yapay zekâ asla (`record_merge` AI yasak listesinde; DB tetikleyicisi `record_merge_guard` insan dışı aktörde `merged_into`
değişikliğini MI006 ile reddeder). Migration `033_record_merge.sql`; sözleşme `packages/shared/src/v06merge.ts`; saf kurallar
`packages/domain/src/record-merge.ts`; API `services/record-merge.ts`, `routes/merge.ts`; web `components/RecordMerge.tsx`, sözlük
`i18n/v06merge.ts`.

- **Olası mükerrerler** (`GET /api/merge/:kind/suggestions`): içe aktarımın `DuplicateIndex` / `scoreCompany` / `scorePerson`
  kuralları canlı kayıtlar üzerinde (eski kayıt önce, kesin eşleşmeler önce; en çok 200 ikili, kayıt başına 5). Müşteri e-posta /
  telefon eşleşmesi **yalnız kör indeksle** (`pii_bidx`) — toplu çözme yok; birleştirilmiş kayıtlar ve "Ayrı kayıtlar" denen ikililer
  (`duplicate_dismissals`, güncellenmez) listede yok.
- **Karşılaştırma** (`GET /api/merge/:kind/compare?a=&b=`): yan yana alanlar, açık / kapanmış proje ve bağlı kişi sayıları. Müşteri /
  kişi karşılaştırması iki kaydı çözer ve `contact_access_log`'a `merge_compare` amacıyla yazılır (günlük sınırı tüketmez).
- **Birleştir** (`POST /api/merge`): yönetici kalan kaydı ve alan alan değeri seçer. Varsayılan: kalan kaydın değeri; kalanda boş
  alan diğerinden dolar. **Hassas alanlar** (IBAN / banka, vergi no / dairesi, fatura unvanı / adresi; müşteride vergi + fatura adresi)
  kendiliğinden dolmaz: değerler farklıysa açık seçim gerekir (409 `SENSITIVE_CHOICE_REQUIRED`, `details.fields`). Liste alanlarında
  (hizmet türleri, müşteri kişileri) "ikisi de" birleşimi. Birleşen kayıt **silinmez**: müşteri / tedarikçide `merged_into + merged_at +
  merged_by` (CHECK ile birlikte zorunlu), kişide ayrıca `status = 'merged'`; zincir engelli; her birleştirme `record_merges`'te
  (seçimler, değişen alanlar, taşınan bağlantılar) + denetim izi.
- **Bağlantılar:** kişi birleştirmesinde ona birleşmiş eski kişiler kalan kişiye çevrilir. Müşteri / tedarikçide **geçmiş yeniden
  yazılmaz** — kapanmış / geçmiş projeler, belgeler, teklifler, sözleşmeler, ödemeler, kontrat fiyatları, gelen kutusu geçmişi birleşen
  kayıtta kalır. Bağlı kişiler varsayılan olarak kalan firmaya taşınır ("Bağlı kişileri kalan kayda taşı", kapatılabilir). **"Açık
  projeleri de taşı"** (varsayılan kapalı): müşteride açık / kazanılmış, kapanmamış projelerin müşterisi (ad dahil) kalan kayda geçer ve
  bu projelerin belgeleri mevcut eskitme tetikleyicisiyle `stale` olur (yeniden üretilmeden gönderilemez); tedarikçide yalnız
  **gönderilmemiş** RFQ'lar (taslak / onay bekleyen) geçer, gönderilmiş talepler, teklifler, sözleşmeler değişmez.
- **Görünürlük ve aramalar:** listeler, seçiciler, sıralama (tedarikçi önerisi), dışa aktarım ve içe aktarım eşleştirmesi birleşmiş
  kayıtları göstermez (`includeMerged=1` / "Birleştirilmiş kayıtları göster" ile görünür, "Birleştirildi → X" etiketiyle). Birleşmiş
  kaydın kartında "X kaydına birleştirildi" + "Kalan kaydı aç". Gelen e-posta (müşteri kör indeksi ve tedarikçi adresi), WhatsApp
  numarası, e-fatura VKN eşleşmesi, talep alımında müşteri, teklif / finans ad eşleşmesi kalan kayda çözülür; açık RFQ eşleşmesi birleşen
  tedarikçinin eski RFQ'larını da bulur.
- **Geri alma** (`POST /api/merge/:id/undo`, "Son birleştirmeler"): yalnız hiçbir bağlantı taşınmadıysa (`repointed_total = 0`,
  CHECK) — kayıt yeniden etkin olur, kişide önceki durum döner, denetim izi kalır; kalan kayda kopyalanan değerler geri alınmaz. Bağlantı
  taşındıysa geri alma sunulmaz ve ekranda açıkça yazılır (409 `MERGE_UNDO_UNAVAILABLE`, `details.reason`: `repointed` / `undone` /
  `survivor_merged`).
- Yönetici dışı her kullanıcı tüm uçlarda 403 `ADMIN_ONLY`; kiracı izolasyonu FORCE RLS (yeni tablolar `apply_standard_policies`).
- Hata kodları: `ADMIN_ONLY`, `MERGE_SAME_RECORD`, `MERGE_REQUIRED_FIELD`, `ALREADY_MERGED`, `INVALID_MERGE_CHOICE`,
  `SENSITIVE_CHOICE_REQUIRED`, `MERGE_ALREADY_UNDONE`, `MERGE_UNDO_UNAVAILABLE` (EN metinleri `apps/web/src/i18n/errors.ts`).
- Test: `packages/domain/test/record-merge.test.ts`, `apps/api/test/record-merge.test.ts` (RM-01…RM-10, docs/10), e2e 32.

## 16. Veri havuzu mimarisi (ileride — yalnız tasarım, kurallar B)

**İlke:** kiracı izolasyonu bozulmaz; havuz ayrı bir yerdir ve kiracı verisi havuza otomatik akmaz (ana çatı 2'nin kontrollü istisnası,
§22.6).
- **Ayrı şema / rol:** `pool` şeması (tercihen ayrı veritabanı), yalnız tedarikçi / tesis bilgisi (müşteri / firma bilgisi asla).
  Uygulama rolü `mice_app` havuz tablolarına doğrudan erişemez; tek kapı `pool_search(category, city, filters, page)` gibi
  SECURITY DEFINER fonksiyonlar (sonuç sayısı tavanlı, alan listesi sabit). Havuza yazma yalnız platform ekibinin `pool_admin` rolü.
- **Sorgu limiti:** kiracı × gün kotası (ör. 200 arama, sayfa başı 10, en fazla 3 sayfa), kategori + şehir zorunlu (boş sorgu yok),
  toplam kayıt sayısı ve tam liste döndürülmez; dışa aktarım uç noktası yok.
- **Kazıma koruması:** kota + hız sınırı (Redis), aynı kiracıdan ardışık sayfalama / alfabetik tarama örüntüsü tespiti, sonuç
  sıralamasında kiracıya özgü kararlı karıştırma (tam liste birleştirmeyi zorlaştırır), kayıt başına görünmez filigran alanları (sızan
  listenin kaynağını bulmak için), kişi iletişim bilgisi varsayılan kapalı (avukat onayı olmadan açılmaz).
- **Ücretlendirme:** kiracı başına `pool_subscriptions` (paket, kota) + `pool_usage` (her arama / kayıt görüntüleme; faturaya esas,
  append-only). Kayıt "projeye aktar" ile kiracıya kopyalanır (kaynak = havuz, sürüm), havuz güncellemesi kiracı kopyasını
  değiştirmez, yalnız öneri kartı açar.
- **Kalite:** platform düzenli günceller; acenta geri bildirimi (yanlış / kapandı) ayrı tabloya, kiracı kimliği havuz kaydında
  görünmez.
- **Acentanın katkısı:** varsayılan yok; açık rıza + anonimleştirme + avukat görüşü sonrası (S-24 ile birlikte).

**Avukata sorulacaklar (KVKK / rekabet):**
1. Havuzdaki tesis kayıtlarında gerçek kişi verisi (satış müdürü adı, cep telefonu, e-posta) — işleme şartı (meşru menfaat mi, açık
   rıza mı), aydınlatma kimin tarafından ve nasıl yapılır?
2. Platform havuzda **veri sorumlusu** mu, acentalar adına **veri işleyen** mi? Havuz kaydını projeye aktaran acentanın rolü?
3. Kamuya açık kaynaklardan (web sitesi, fuar katalogları) toplanan iletişim bilgisinin ticari amaçla paylaşımı (KVKK md. 5/2-d
   "alenileştirme" sınırları).
4. Acentaların kendi tedarikçi verisinden havuza katkı (anonim fiyat / kapasite dahil) — rıza, anonimleştirme yeterliliği, 4054
   sayılı Kanun açısından rakip acentalar arası bilgi değişimi riski (fiyat sinyali).
5. Yurt dışı aktarım: havuz AB'de barındırılırsa (S-05) TR kaynaklı kişisel veri için md. 9 şartları / standart sözleşme.
6. İlgili kişi başvurusu (silme / düzeltme) havuzda ve havuzdan kopyalanmış kiracı kayıtlarında nasıl yürütülür?
7. Saklama süresi ve güncel olmayan kişi verisinin imhası.
8. Ücretli erişimin "kişisel veri satışı" olarak nitelenme riski ve sözleşme / kullanım koşulları maddeleri.
9. Kazıma / sızıntı durumunda bildirim yükümlülüğü (72 saat) ve sorumluluğun acenta ile paylaşımı.
10. Filigran / iz verisi tutmanın kendisinin kişisel veri işleme sayılıp sayılmadığı.

## 17. Kapsam ve takvim (kurallar B)

Güncel v0.5 kapsam ve süre tahmini ile önerilen sıra [docs/12 "v0.5 güncel plan (PRD v0.5)"](12-v05-kararlar.md#v05-güncel-plan-prd-v05)
bölümündedir. Özet: kongre (S-04, Faz 2–3) ve GDS (S-16, Faz 3) ertelendiği için v0.5 ≈ **95–110 → ≈ 85–100 geliştirici-haftası**
(eklenen §20 kuralları dahil); yapılmış v0.5-A + kurallar A/B düşüldüğünde kalan ≈ 35–45 hafta.
