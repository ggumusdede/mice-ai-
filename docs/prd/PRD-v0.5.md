# Claude Code brief — World MICE Club / MICE AI Operations OS — PRD v0.5

> Bu dosya ürün sahibinin onayladığı **PRD v0.5**'tir ve repodaki `CLAUDE.md` kurallarıyla birlikte uygulanır.
> Önerilen konum: `docs/prd/PRD-v0.5.md`.

## Görev

1. **Oku:** `CLAUDE.md`, `docs/12-v05-kararlar.md`, ardından bu dosyanın tamamı. Önce **Bölüm 0** ve **Bölüm 20–23**.
2. **Öncelik kuralı:** Bu PRD'deki bir ifade eski bölümlerle veya `docs/12` ile çelişirse **Bölüm 20–23 ve Bölüm 21'deki "Nihai karar" sütunu geçerlidir**.
3. **Ana çatı:** **Bölüm 22**'deki 6 değişiklik ürün sahibince **onaylanmıştır**; bunlar için tekrar onay sorma. `CLAUDE.md`'deki ana çatı listesini bu maddelere göre güncelle (tarih: 29.11.2026, kaynak: PRD v0.5 Bölüm 22).
4. **Uygula:** Bölüm 20'deki kuralları mevcut v0.5-A koduna **eklemeli** olarak uygula. Kural ve eşikler `rules` tablosuna (`DEFAULT_RULES`) girer, kodda sabit olmaz. Özellikle şunlar:
   - 20.1 Bölünmüş teklif (çok para birimli teklif)
   - 20.2 TCMB kuru + %1 banka farkı, +%3 **öneri** (`quoteFxBufferDefault` 0 kalır)
   - 20.3 Yapılandırılmış iptal / attrition ceza takvimi
   - 20.4 Marj: blok kalkar, %15 markup hedefi, renk eşikleri (≥15 yeşil · 10–15 açık sarı · 5–10 sarı · <5 kırmızı), hedef altında gerekçe zorunlu
   - 20.5 Müşteri teklifi her zaman yönetici / vekil + her seferinde Face ID; `margin_override` biyometri listesinden çıkar; RFQ hatırlatması dahil otonom dış mesaj yok
   - 20.6 Akreditasyon alanları (yalnız uyarı; ödemede IBAN zorunlu)
   - 20.7 Kontrat fiyatı yalnız öngörü, RFQ'da referans; yıllık hacim / hedef
   - 20.8 PO zorunluluğu, müşteri belgeleri + son geçerlilik, vade hatırlatma kartları, müşteri bazlı uyum kuralları
   - 20.9 Prim paneli (yalnız sahibi / yönetici + salt okuma mali müşavir; yönetici onaylar ve kesinleştirir)
   - 20.10 Anket etkinlikten +1 gün; özet rapor, harcama özeti (alış / kâr asla), tekrar eden etkinlik hatırlatması
   - 20.11 Yurt dışı (outbound) Faz 1, saat saat program + konuşmacı, TR resmi tatilleri otomatik; kongre kaydı ve GDS **ertelendi** (Faz 2–3 / Faz 3)
   - 20.13 SSO (Google / Microsoft) + Face ID, mali müşavir salt okuma rolü
5. **Cevapla:** **Bölüm 23**'teki 17 soruyu `docs/14-v05-muhendislik-cevaplari.md` dosyasında cevapla. Mevcut kurala uy: `[Ürün kararı]` ve `[Doğrulanmalı]` işaretlerini kullan.
6. **Plan:** v0.5 için güncel kapsam ve süre tahminini çıkar. Kongre (S-04) ve GDS (S-16) ertelendiği için docs/12'deki tahmin değişir. Önerilen sıralamayı `docs/12`'ye ekle.
7. **Sor:** Bu PRD'nin kapsamadığı ya da hâlâ belirsiz kalan her ürün kararında işi durdur ve ürün sahibine sor (CLAUDE.md kuralı). Bilinen belirsizlik: 20.5'teki pazarlık onayı "yetkiyi kazanan **satışçı** onaylar; sonuç %15 markup altındaysa yönetici" olarak yorumlandı. Uygulamadan önce teyit et.
8. **Test:** Testleri yeşil tut, yeni kurallar için senaryo ekle (`docs/10`), `docs/README.md`'deki durum tablosunu güncelle.

## Uygulanmayacaklar (bu sürümde)

- Kongre kaydı / yaka kartı / abstract (Faz 2–3)
- GDS / NDC bilet kesimi (Faz 3)
- Sunucu tarafı ses (v0.6)
- Acentalar arası veri havuzu (SaaS açılışında, avukat görüşünden sonra)
- 20.000 kayıtlık kurucu veri yüklemesi (v0.6)

---

Ürün Gereksinim Dokümanı — Sürüm 0.5

29 Kasım 2026 · Gizli — yalnızca geliştirme ekibi için

# 0. v0.5 sürüm notu — önce bunu okuyun

- **Öncelik:** Bu sürümde Bölüm 20–23 yenidir. Eski bölümlerdeki bir ifade Bölüm 20–23 ile çelişirse **Bölüm 20–23 geçerlidir**. Çelişen eski ifadeler mümkün olduğunca yerinde düzeltilmiş ve “(v0.5)” ile işaretlenmiştir.

- **Kaynaklar:** (1) Ürün sahibiyle 22 Kasım 2026 soru turları (iş kuralları), (2) repodaki docs/12-v05-kararlar.md (S-01…S-26, D-1…D-3, M-1…M-3, L-1, B-1, F-1). İkisi arasındaki çakışmalar ürün sahibiyle 29 Kasım 2026’da çözülmüş; sonuç Bölüm 21’dedir.

- **Ana çatı değişiklikleri** (CLAUDE.md “sormadan bozma” listesi) ürün sahibi tarafından onaylanmıştır; liste Bölüm 22’dedir. Bu maddeler için ayrıca onay sormaya gerek yoktur.

- **Marka:** World MICE Club (worldmiceclub.com, app.worldmiceclub.com) — docs/12 B-1.

# 1. Amaç ve vizyon

Bu doküman; kurumsal toplantı, kongre, teşvik gezisi ve etkinlik (MICE) organize eden butik bir seyahat acentası için yapay zekâ destekli bir operasyon sisteminin iş kurallarını tanımlar. Sistem önce tek bir acentada kullanılacak, kanıtlandıktan sonra başka acentalara SaaS olarak sunulacaktır.

Sürüm 0.2, mühendislik tarafının çerçeve dokümanını (sistemin ne olduğu, aktörler, proje mantığı) iş kuralları dokümanıyla (sistemin nasıl çalışacağı) birleştirir. Temel mantık: müşteri talebi açılır → hizmetler belirlenir → tedarikçi teklifleri alınır → müşteri teklifi onaylanır → rezervasyon → operasyon → finansal kapanış. Her aşama aynı proje kaydına bağlıdır; yeni bağımsız dosya oluşmaz.

- **Hedef 1 — Hız:** Talebin gelişinden müşteriye fiyatlı teklif gönderilmesine kadar geçen süre bugün en az 3–4 gün. Başlangıç hedefi: 2 iş günü (ölçüm tanımı Bölüm 17). Haftalık raporda düzenli tutturulursa hedef sıkılaştırılır.

- **Hedef 2 — Hata:** Teklif, sözleşme, program ve kâr-zarar arasındaki tutarsızlıkların yapısal olarak sıfırlanması.

- **Hedef 3 — İnsan gücü:** Tekrarlayan işlerin (ayıklama, fiyat toplama, takip, karşılaştırma, belge üretimi, eşleştirme) yapay zekâya devredilmesi; insanın yalnızca karar ve ilişki noktalarında kalması.

- **Hedef 4 — Öğrenme:** Her kapanan projenin fiyat, tedarikçi ve talep bilgisini sisteme geri besleyerek bir sonraki işi daha iyi yapması.

# 2. Mevcut süreç ve çözülecek problemler

Bugünkü akış: Talep WhatsApp veya e-posta ile acenta sahibine gelir → sahibi inceler ve ekibe delege eder → ekip tedarikçilerden fiyat toplar → fiyatın gerçek değeri değerlendirilir (iyi fiyat mı, normal fiyat mı) → normal fiyatlarda ikinci tur pazarlık yapılır → müşteriye teklif gider → onay, sözleşme, operasyon, fatura ve kapanış.

Gözlenen tipik hatalar:

- Tedarikçiyle imzalanan sözleşme ile müşteriye giden teklif arasında kişi sayısı, menü, oda sayısı ve tutar farkları.

- Müşteriye giden teklifte kalem eksikliği (ör. bir günün salon / coffee break bedelinin unutulması).

- Tarih veya kapsam değiştiğinde kâr-zarar tablosu ve program belgelerinin eski senaryoda kalması.

- Sözleşmelerde boş bırakılan alanlar (müşteri / fatura bilgisi), yanlış etiketlenmiş alanlar, tarih tutarsızlıkları.

- Bilginin Excel, bulut klasörü ve e-posta arasında dağınık olması; tek doğru kaynağın bulunmaması.

- Gelir yoğunluğunun az sayıda müşteride olması (stratejik risk; satış modülüyle ele alınır).

# 3. Temel tasarım ilkeleri

1.  **Tek doğru kaynak:** Her bilgi tek bir yerde tutulur. Belgeler veriden üretilir; belge üzerinde elle veri tutulmaz.

2.  **Onay kapıları:** Para, taahhüt veya dış iletişim içeren her kritik adım tanımlı bir onaydan geçer. Önce yapay zekâ filtreler; kurala uymayan durumları önce ekip düzeltir, sonra onaya gelir.

3.  **İnsan imzası:** Yapay zekâ taslak hazırlar; dışarıya giden her mesaj insan onayıyla ve insanın kendi adresinden gider. Metinler acenta sahibinin üslubunda yazılır.

4.  **Kısa ve net iletişim:** Uzun metin yok. Müşteri ve tedarikçi yazışmaları kısa, hızlı, net.

5.  **Değişiklik yayılımı:** Bir veri değiştiğinde ona bağlı tüm belgeler “eski” olarak işaretlenir ve yeniden üretilmeden gönderilemez.

6.  **Silinmez kayıt:** Hiçbir veri silinmez; her değişiklik kim / ne zaman / ne olarak loglanır.

7.  **Belirsizlikte dürüstlük:** Karşılaştırılacak veri yoksa sistem tahmin yapmaz, “bilmiyorum / veri yok” olarak işaretler.

8.  **Çok kiracılı (multi-tenant) veri modeli:** İlk günden her kayıt bir acenta kimliği taşır; kurallar ve eşikler acenta bazında tanımlanır.

# 4. Aktörler, roller ve yetki modeli

## Dış aktörler

- **Müşteri:** Organizasyona ihtiyaç duyan şirket / kurum. Sisteme giriş yapmaz; ilişkiyi acenta yönetir. Teklifi giriş gerektirmeyen online linkle onaylar.

- **Tedarikçi:** Otel, transfer, ekipman, etkinlik, bilet vb. hizmet sağlayıcı. Yalnızca kendisine yöneltilen talepleri ve kendi kayıtlarını görür (bkz. Bölüm 10).

- **Yapay zekâ:** Arka plandaki operasyon yardımcısı; karar sahibi değildir. Yalnızca acentanın tanımlı kuralları ve Bölüm 6’daki yetki sınırları içinde çalışır.

## Acenta içi roller

| **Rol**                   | **Sorumluluk**                                     | **Kritik yetkiler**                                                                                                  |
|---------------------------|----------------------------------------------------|----------------------------------------------------------------------------------------------------------------------|
| Admin — acenta yöneticisi | Strateji, fiyat ve risk kararları                  | Tedarikçi akreditasyonu, teklif / konfirmasyon / sözleşme / ödeme onayı, kural ve eşik yönetimi, ekip yetki seviyesi |
| Clerk — satış / proje     | Talep, RFQ, teklif, müşteri iletişimi              | Yetki seviyesine göre teklif gönderimi; aday tedarikçi kaydı açma                                                    |
| Clerk — operasyon         | Konfirmasyon sonrası takip                         | Takvim görevleri, rooming list, değişiklik kaydı                                                                     |
| Saha sorumlusu            | Etkinlik günü uygulama                             | Limit içinde ekstra hizmet onayı (müşteri onayı kaydıyla)                                                            |
| Finance — finans          | Alış/satış tutarları, fatura, alacak-borç, kapanış | Fatura eşleştirme, müşteri faturasını muhasebe yazılımında kesme                                                     |
| İmza yetkilisi            | Sözleşme imzası                                    | Kurucular + yönetici tarafından yetkilendirilmiş ekip üyeleri                                                        |

## Kişi bazlı yetki seviyesi

Onay yetkisi sabit tutar eşiğine göre değil, kişiye göre verilir. Gerekçe: teklifin satılabilirliği matematikten çok tecrübeye (know-how) dayanır.

- Seviyeler: “her teklif onaya” → “belirli müşteri / etkinlik tipinde serbest” → “tam yetki”.

- Seviyeyi yalnızca yönetici değiştirir; sistem kimseyi otomatik terfi ettirmez.

- Sistem karar verisini sağlar: kişinin kaç teklifi düzeltildi, düzeltmede fiyat / marj ne kadar değişti, kazanma–kaybetme oranı.

- Know-how ekranı: teklif hazırlayan kişi benzer geçmiş projeleri (hangi fiyatla kazanıldı / kaybedildi) yan yana görür.

- 6\. ayda planlı yetki devri gözden geçirmesi yapılır.

# 5. Proje ve hizmet kalemi modeli

Proje tek kayıttır; içinde ayrı hizmet kalemleri bulunur. Örnek: 80 kişilik, iki gecelik toplantı projesi = konaklama + toplantı salonu + yiyecek-içecek + havalimanı transferi + teknik ekipman.

- Kalem türleri: konaklama, salon, yiyecek-içecek, transfer, teknik/ekipman, etkinlik/aktivite, bilet, diğer.

- Her kalemin kendi RFQ süreci, tedarikçi teklifleri ve teklif sürümleri, seçilen tedarikçisi, rezervasyonu, sözleşmesi ve finans satırları (alış, satış, borç, alacak, fatura) vardır.

- Müşteri teklifi, kalemlerin bir paket halinde birleşimidir; seçenekler (2–3) kalem kombinasyonları olarak kurulur.

- Değişiklik kalem düzeyinde izlenir; etkisi proje toplamına ve bağlı belgelere yayılır.

# 6. Yapay zekâ yetki sınırları

“Yapay zekâ yetkileri dahilindeki otomatik görevleri yürütür” ifadesi kapalı bir listeyle tanımlanır. Listede olmayan hiçbir işlem otonom yapılamaz.

| **Seviye**            | **Kapsam**                                                                                                                                                                                                                                                                                                    |
|-----------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Otonom (onaysız)      | Talep ayıklama, belge okuma (teklif, sözleşme, fatura, ekstre), hesaplama ve normalizasyon, karşılaştırma, fark raporu, alarm ve iç görev oluşturma, ekibe iç hatırlatma, taslak üretimi, kısa liste önerisi. (v0.5) Dış istisna yoktur: RFQ hatırlatması dahil dışarıya giden her mesaj hızlı onaydan geçer. |
| Öneri (insan onaylar) | Müşteriye eksik bilgi sorusu, RFQ gönderimi, pazarlık mesajları, ekip ataması, marj önerisi, müşteri teklifi, opsiyon uzatma talebi, revizyon talebi, kontrol listesine yeni soru, fatura–ödeme eşleşmesi düşük güvenliyse eşleşme.                                                                           |
| Yasak                 | Para hareketi veya ödeme talimatı, tedarikçiye konfirmasyon, sözleşme imzası, tedarikçi akreditasyonu, kural / eşik / yetki değişikliği, kayıt silme, insan onayı olmadan dışarıya mesaj (istisna yok, v0.5).                                                                                                 |

- Her yapay zekâ çıktısı güven puanı taşır; eşik altındaki çıktılar insan doğrulamasına düşer.

- Yapay zekâ yalnızca erişim izni olan veriyi kullanır (acenta ve rol bazlı izolasyon).

- Dışarıya giden metinler insanın adresinden ve üslubunda gider; alıcı yapay zekâyla yazıştığını hissetmemelidir.

# 7. İş akışı — 9 adım

Akış 0’dan 8’e ilerler ve hizmet kalemi düzeyinde çalışır; tüm adımlar ortak veri merkezinden okur ve oraya yazar. “Onay kapısı” işaretli adımlar yönetici onayı veya tanımlı kural olmadan geçilemez.

## Adım 0 — Talep analizi

- Girdi: e-posta, WhatsApp (Business API) veya ekibin girdiği telefon notu.

- Ayıklama: müşteri, etkinlik tipi, tarih ve esnekliği, kişi sayısı, oda dağılımı (SGL/DBL), şehir/semt, salon düzeni, yiyecek-içecek, teknik ihtiyaç, transfer, bütçe, karar tarihi, fatura bilgisi. Her alana güven puanı.

- Mükerrer kontrolü: aynı müşteri + aynı tarih için açık proje varsa uyarı.

- Eksik listesi: öğrenen kontrol listesine göre eksikler bulunur; müşteriye gidecek kısa soru taslağı hazırlanır.

- Ön eşleştirme: şehir/semt ve kapasiteye uyan akredite tedarikçi ön listesi.

- Ölçüm: talebin kayıt zamanı tutulur, mesai saati sayacı başlar (2 iş günü hedefi; tanım Bölüm 17).

**Kararlar:**

- **Eksik bilgi sorusu:** Yapay zekâ taslak hazırlar, ekip gönderir (fiyat içermediği için yönetici onayı gerekmez).

- **Proje kodu:** Her talepte otomatik açılır (kaybedilen talepler de ölçülür). Format: PRJ-####—MÜŞTERİ—TARİH—KİŞİ—TESİS.

- **Atama:** Yapay zekâ iş yükü ve müşteri geçmişine göre önerir, yönetici tek tıkla onaylar.

- **RFQ için zorunlu minimum bilgi:** Tarih, kişi sayısı, şehir/semt, oda dağılımı, salon düzeni, bütçe. Bütçe verilmezse ekip segment seçer (ör. 4\*, 5\*, butik) ve akış durmaz.

## Adım 1 — Tedarikçi seçimi ve RFQ

- Kısa liste: önce talep edilen semtteki akredite tedarikçiler, sonra şehrin geri kalanı. Sıralama: kapasite uyumu, geçmiş fiyat avantajı, yanıt hızı, performans skoru.

- Ekip listeye yeni tedarikçi ekleyebilir; kayıt “aday” statüsünde açılır.

- Standart kısa RFQ: tarih, kişi, oda dağılımı, salon, F&B, opsiyon süresi, yanıt için son tarih. Paralel gönderim.

- Takip: 24 saatte yanıt yoksa otomatik hatırlatma; 48 saatte ekibe “telefonla ara” görevi.

- Yanıt okuma: mail / PDF / Excel teklifleri okunur ve fiyat geçmişine kalem kalem yazılır; düşük güven puanlı okumaları ekip doğrular.

**Kararlar:**

- **Aday tedarikçi:** Fiyat alınabilir; müşteriye sunmak ve konfirme etmek için yönetici akreditasyonu şart.

- **RFQ sayısı:** Talep başına 3–5 tedarikçi.

- **Gönderen adres:** Sorumlu ekip üyesinin kendi adresi; tüm yazışma otomatik olarak projeye bağlanır.

## Adım 2 — Karşılaştırma ve pazarlık

- Normalizasyon: tüm teklifler kişi başı / gün başı, KDV hariç, konaklama vergisi ayrı, tek para birimine çevrilir. Gizli maliyetler ayrıca işaretlenir: garanti sayısı, attrition, ödeme, iptal, overtime.

- Konaklama: aynı koşullardaki (tarih, oda tipi, pansiyon, iptal) kamuya açık kanal fiyatıyla kıyaslanır; avantaj yüzdesi hesaplanır (bkz. Bölüm 9).

- Diğer kalemler (salon, coffee break, yemek): aynı şehir / segment / sezondaki geçmiş fiyat medyanıyla kıyaslanır; veri yoksa “bilmiyorum” işaretlenir.

- Sınıflandırma: “iyi fiyat” / “normal fiyat”; marj kademesi otomatik önerilir.

- Pazarlık: “normal fiyat” tekliflerde ikinci tur taslağı yönetici üslubunda hazırlanır, onayla gönderilir.

- Karşılaştırma ekranı: teklifler yan yana; avantaj %, risk maddeleri, önerilen marj.

**Kararlar:**

- **Para birimi:** İç hesap EUR; müşteriye istediği birimde. Kur kaynağı ve tarihi kayıt altında.

- **Pazarlık argümanları:** Sadece hacim, ilişki, esnek tarih, ödeme kolaylığı. Rakip tedarikçi fiyatı argüman olarak kullanılmaz.

- **Tur sayısı:** En fazla 3 tur taslak; sonrası insan (telefon).

## Adım 3 — Müşteri teklifi (onay kapısı)

- Teklif belgesi veriden üretilir: acenta şablonu, proje referansı, konaklama ve hizmet KDV oranları ayrı, güncel konaklama vergisi düzenlemesi uygulanmış, standart opsiyon süresi (ör. 7 iş günü).

- İç kâr-zarar tablosu eş zamanlı üretilir; Kâr÷Satış (marj) ve Kâr÷Alış (markup) ayrı satırlarda.

- Opsiyon uyumu: müşteriye verilen opsiyon, tedarikçi opsiyonundan uzun olamaz; uzunsa teklif bloklanır.

- Müşteriye özel kurallar otomatik uygulanır ve görünür işaretlenir (ör. belirli müşterilere ödeme/iptal maddesi eklenmemesi).

- Onay ekranı: kurala uyan teklif tek tık; uymayan teklifte yalnızca kural dışı maddeler gösterilir.

**Kararlar:**

- **Onay (v0.5):** Müşteri teklifi her zaman yönetici veya vekil onayından ve Face ID’den geçer; kişi bazlı yetki tekliflere uygulanmaz (Bölüm 20.5).

- **Marj (v0.5):** Alt sınır / blok yoktur. Hedef proje toplamında %15 markup; renkli uyarı ve gerekçe (Bölüm 20.4).

- **Seçenek sayısı:** Teklifte 2–3 seçenek.

- **Format:** PDF + online onay linki (açılma takibi ile).

## Adım 4 — Müşteri onayı

- Online onay: müşteri seçenek seçip onaylar; açılma zamanı görünür.

- Revizyon: fark listesi çıkarılır; tarih/kişi değiştiyse Adım 1’e, yalnız fiyat konusuysa Adım 2’ye döner.

- Opsiyon alarmı: tedarikçi opsiyonu dolmak üzereyse uyarı + opsiyon uzatma taslağı.

- Sonuç: kazanıldı / kaybedildi kaydı.

**Kararlar:**

- **Kesin onay tanımı:** Müşteri bazında tanımlanır (online onay yeterli veya PO / imzalı form şart).

- **Kapora:** Müşteri bazında kural.

- **Takip:** Yanıt yoksa 2 iş günü sonra ve opsiyon bitiminden 2 gün önce hatırlatma taslağı.

- **Kayıp nedeni:** Zorunlu; girilmeden proje kapanmaz.

## Adım 5 — Konfirmasyon ve sözleşme (onay kapısı)

- Müşteri onayıyla tedarikçi konfirmasyon taslağı hazırlanır.

- Akreditasyon kilidi: tedarikçi “aday” ise süreç durur.

- Sözleşme–teklif karşılaştırması alan alan: tarih, kişi, garanti, oda sayısı/tipi, menü, salon, birim fiyatlar, KDV ve konaklama vergisi ayrımı, ödeme, iptal, attrition, boş alanlar (müşteri / fatura bilgisi).

- Fark raporu ekibe gider; revizyon taslağı hazırlanır; sözleşme temiz olana kadar imzaya geçilmez.

- Karşılıklı koşul riski: tedarikçi koşulları müşteriye verilenlerden ağırsa (ör. tedarikçi %30 ön ödeme istiyor, müşteriden kapora yok) risk tutarı hesaplanıp gösterilir.

- Taahhüt kaydı: rezervasyon / konfirmasyon anında tedarikçiye ödeme yükümlülüğü (borç) ve müşteriden alınacak tutar (alacak) finans kaydına bağlanır; finans faturayı beklemez.

- İmzalanan versiyon kilitlenir; sonraki her değişiklik ek protokol olarak işlenir ve Adım 6 değişiklik akışını tetikler.

**Kararlar:**

- **Koşul riski:** Risk tutarıyla yöneticiye gelir; karar yöneticinin.

- **İmza yetkisi:** Kurucular + yetkilendirilmiş ekip üyeleri (yönetici onayından sonra).

- **İmza yöntemi:** Islak imza + tarama (e-imza sonraki fazda değerlendirilebilir).

- **Şablon:** Acentanın kendi sözleşme şablonu öncelikli; tedarikçi isterse onunki (sistem her durumda fark kontrolü yapar). Acenta şablonu hukuki kontrolden geçirilecektir.

## Adım 6 — Operasyon takibi

- Sözleşme tarihlerinden otomatik takvim: final kişi sayısı / attrition tarihi, rooming list, menü onayı, teknik brief, transfer listesi, ödeme vadeleri; her biri sorumluya görev.

- Değişiklik akışı: yeni maliyet/satış/marj, eskiyen belgeler, tedarikçiye gidecek bildirim hesaplanır; marj eşik altına düşerse yöneticiye gelir.

- Rooming list kişisel veri katmanında, şifreli tutulur (KVKK).

- Saha: kontrol listesi, anlık sorun ve ekstra harcama kaydı → doğrudan Adım 7’ye.

- Etkinlik süresince yöneticiye ve müşteriye günlük 3 satırlık özet.

**Kararlar:**

- **Saha ekstra:** Limit içinde saha sorumlusu karar verir; her durumda müşteri temsilcisinin yazılı onayı kaydedilir.

- **Saha aracı:** Mobil uyumlu web paneli (ayrı uygulama yok).

- **Fiyat farkının yansıtılması:** Ekip karar verir; yansıtılmazsa “yansıtılmadı + gerekçe” kaydı zorunlu. Proje ve müşteri bazında toplam yansıtılmayan tutar yönetici ekranında.

- **Rooming list:** Online form ve standart Excel şablonu; müşteri seçer.

## Adım 7 — Fatura, ödeme ve tahsilat (onay kapısı)

- Tedarikçi faturası (e-fatura / PDF) okunur, proje ve sözleşme kalemine bağlanır; tutar farkında alarm.

- Vade takvimi sözleşmeden çıkarılır; her ödeme talebi yönetici onayına gelir.

- Banka hareketi ↔ fatura ↔ proje eşleştirmesi. Eşleşmeyen ödeme için sistem “bu ödeme nereye fatura edildi?” diye sorar; ödeme kapanana kadar ödemeyi yapan kişiye her gün hatırlatılır.

- Müşteri faturası taslağı: sözleşme + onaylı ekstralar. Vade ve tahsilat takibi.

- Komisyon mutabakatı: ayrı faturalanan tedarikçi komisyonları (KDV dahil / ayrı oranlar) listelenir.

- Anlık kârlılık: beklenen kâr (teklif aşaması) ve gerçekleşen kâr (kesinleşen gelir-gider) ayrı izlenir; marj ve markup ayrı.

- Finans süreç boyunca dahildir: teklifte alış/satış/beklenen kâr, rezervasyonda borç/alacak, operasyonda ek hizmet/iptal/fiyat farkı, kapanışta mutabakat.

**Kararlar:**

- **Banka verisi:** Başlangıçta ekstre yükleme; banka entegrasyonu sonraki faz.

- **Müşteri faturası:** Sistem taslak üretir, muhasebe mevcut muhasebe yazılımında keser.

- **Ödeme onayı:** Her ödeme tek tek (ilk 6 ay).

- **Fatura edilmemiş ödeme:** 7 gün açık kalırsa yöneticiye eskale.

## Adım 8 — Kapanış ve öğrenme

- Kapanış kontrolü: tüm tedarikçi faturaları geldi, müşteri faturası kesildi, tahsilat tamam, fatura edilmemiş ödeme yok, komisyonlar mutabık.

- Plan vs gerçekleşen: marj sapma nedenleri (yansıtılmayan farklar, saha ekstraları, kur farkı).

- Gerçekleşen fiyatlar fiyat geçmişine yazılır.

- Tedarikçi skoru güncellenir: yanıt süresi, sözleşme hata sayısı, saha sorunları, fatura uyumu.

- Ekip kaydı: teklif düzeltmeleri, kazanma/kaybetme (yetki seviyesi verisi).

- “Bu projede neyi geç öğrendik?” sorusu; cevaplar talep kontrol listesine soru önerisi olur.

**Kararlar:**

- **Kontrol listesi:** Yapay zekâ yeni soru önerir, yönetici onaylar.

- **Düşük tedarikçi skoru:** Yöneticiye uyarı; akreditasyon kararı yöneticide.

- **Müşteri anketi:** Her projede 3 soruluk kısa anket.

- **Kapanış süresi:** Etkinlik bitiminden en geç 30 gün; aşılırsa uyarı.

# 8. Veri merkezi

Tek veritabanı, 8 blok. Her kayıt acenta kimliği taşır.

| **Blok**                    | **İçerik**                                                                                                                                                        | **Not**                              |
|-----------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------|--------------------------------------|
| 1\. Tedarikçiler            | Tür, şehir/semt, koordinat, kapasite, salonlar, statü (aday / akredite / pasif), kontak geçmişi, komisyon yapısı, vergi ayrımı, ödeme koşulları, performans skoru | Akreditasyonu yalnız yönetici verir  |
| 2\. Fiyat geçmişi           | Tedarikçi, kalem, tarih, sezon, kişi, pansiyon, iptal koşulu, ilk fiyat, pazarlık sonrası fiyat, gerçekleşen fiyat                                                | “İyi fiyat” kararının temeli         |
| 3\. Kanal fiyatları         | Aynı koşullardaki OTA / toptancı fiyat anlık görüntüsü + zaman damgası                                                                                            | Yalnız konaklama                     |
| 4\. Müşteriler ve projeler  | Müşteri kartı, kontaklar, müşteriye özel kurallar (onay tanımı, kapora, özel maddeler); proje kaydı ve tüm bağlı belgeler                                         | Tek proje = tek kayıt                |
| 5\. Kurallar ve eşikler     | Marj kademeleri, onay kuralları, vergi oranları, rol yetkileri, kişi yetki seviyeleri                                                                             | Kod değil tablo; yönetici değiştirir |
| 6\. Belgeler ve versiyonlar | Teklif, sözleşme, program, kâr-zarar; her biri veriden üretilir, versiyonlu                                                                                       | Veri değişince “eski” işaretlenir    |
| 7\. Finans                  | Tedarikçi/müşteri faturaları, ödemeler, tahsilatlar, komisyonlar                                                                                                  | Fatura edilmemiş ödeme listesi       |
| 8\. Öğrenen kontrol listesi | Etkinlik tipine göre talep analizi soruları                                                                                                                       | Kapanışta beslenir                   |

## Değişmez veri kuralları

- Hiçbir veri silinmez; tam denetim izi (audit log).

- Her bilgi tek bir yerde tutulur; belgeler okur, kopyalamaz.

- Erişim ayrımı: her acentanın kendi çalışma alanı; tedarikçi yalnızca kendisine açılan kayıtlar; yapay zekâ yalnızca izinli veri.

- Kişisel veriler (rooming list vb.) ayrı, şifreli katmanda; saklama kuralı rıza bazlıdır (Bölüm 17, madde 9).

- İlk veri yükü: yalnızca son 12–18 ayın kapanmış projeleri, elle doğrulanarak yüklenir (kirli veriyle öğrenmeyi önlemek için).

# 9. Fiyat değerlendirme ve marj mantığı

Konaklama kalemlerinde fiyatın kalitesi kamuya açık satış kanallarıyla (OTA ve toptancı platformlar) kıyaslanarak ölçülür.

- Avantaj % = (Kanal fiyatı − Tedarikçinin acentaya verdiği net fiyat) ÷ Kanal fiyatı

- Avantaj ≈ %0 (kanal fiyatıyla aynı) → yalnızca ~%5 servis bedeli eklenir.

- Avantaj ≈ %20 (tedarikçi kanal komisyonu kadar indirim vermiş) → ~%25 marj.

- Tüm oranlar maliyet üzerine markup’tır (100 alış → %25 markup → 125 satış; Kâr÷Satış = %20). Ekranlarda markup ve marj her zaman ayrı gösterilir.

| **Kanal fiyatına göre avantaj** | **Uygulanacak markup (maliyet üzerine)** |
|---------------------------------|------------------------------------------|
| %5’in altı                      | %5                                       |
| %5 – %10                        | %10                                      |
| %10 – %15                       | %15                                      |
| %15 – %20                       | %20                                      |
| %20 ve üstü                     | %25                                      |

- (v0.5) Tablo fiyatı belirlemez; satışçıya bilgi olarak gösterilir. Satışçı avantajı görerek markup’ı kendisi girer. Proje hedefi %15 markup (Bölüm 20.4).

Karşılaştırma koşulları birebir aynı olmalıdır: tarih, oda tipi, pansiyon, iptal koşulu. İadesiz bir kanal fiyatı esnek grup fiyatıyla kıyaslanmaz. Salon, coffee break, yemek gibi kalemlerde kamuya açık referans olmadığından iç fiyat geçmişi kullanılır.

# 10. Tedarikçi erişimi ve entegrasyonlar

## Tedarikçi erişimi — karma model (karar)

- RFQ, sorumlu ekip üyesinin e-posta adresinden gider.

- Mailin içinde giriş gerektirmeyen, tek projeye/kaleme özel ve süreli bir link bulunur; tedarikçi isterse fiyatını yapılandırılmış forma girer.

- Tedarikçi linki kullanmazsa mail / PDF / Excel yanıtı yapay zekâ tarafından okunur.

- Tedarikçi portala üye olmaya zorlanmaz; yalnızca kendi talep ve kayıtlarını görür.

- Ölçüm: form ile gelen yanıt oranı izlenir; zamanla yapılandırılmış veri oranının artması hedeflenir.

## Entegrasyonlar

| **Sistem**                                  | **Kullanım**                                     | **Durum / risk**                                                                                    |
|---------------------------------------------|--------------------------------------------------|-----------------------------------------------------------------------------------------------------|
| E-posta (Google Workspace vb.)              | Talep alma, RFQ, yazışmaların projeye bağlanması | Standart API                                                                                        |
| WhatsApp                                    | Talep alma, saha iletişimi                       | Kişisel hesap entegre edilemez; WhatsApp Business API gerekir                                       |
| OTA / toptancı fiyatları                    | Kanal fiyat karşılaştırması                      | Otomatik veri çekme kullanım şartlarına takılabilir; resmi API / iş ortaklığı erişimi araştırılmalı |
| Muhasebe yazılımı: Mikro Yazılım (e-portal) | Fatura verisi                                    | API / veri aktarım desteği bilinmiyor; ilk fazda Excel dışa aktarımı yüklenir                       |
| Banka                                       | Ödeme eşleştirme                                 | İlk fazda ekstre yükleme; sonra entegrasyon                                                         |
| E-fatura                                    | Gelen tedarikçi faturaları                       | Okuma; kesim muhasebe yazılımında kalır                                                             |

# 11. Önerilen teknoloji yaklaşımı

- Çekirdek kendi kodumuz olmalı (SaaS hedefi nedeniyle no-code / Notion çekirdekte kullanılmaz).

- Veritabanı: PostgreSQL (ör. Supabase), satır düzeyinde güvenlik ile çok kiracılı yapı.

- Yapay zekâ: büyük dil modeli API’si (anlama, ayıklama, taslak yazma, belge okuma). Her yapay zekâ çıktısı güven puanı ve insan doğrulama yolu ile.

- Web paneli: yönetici, ekip ve saha (mobil uyumlu) ekranları.

- Otomasyon / entegrasyon katmanı: ör. n8n — yalnızca yapıştırıcı olarak.

- Belge üretimi: şablon tabanlı Word/PDF üretimi.

- Geliştirici tercihine açık; ancak yukarıdaki ilkeler (tek kaynak, audit log, multi-tenant, KVKK) bağlayıcıdır.

# 12. Fazlar ve başarı metrikleri

| **Faz**     | **Kapsam**                                                                                                                                | **Başarı ölçütü**                                       |
|-------------|-------------------------------------------------------------------------------------------------------------------------------------------|---------------------------------------------------------|
| Faz 1 (MVP) | Veri merkezi (tedarikçi, fiyat geçmişi, müşteri/proje, kurallar), Adım 0–5, onay kapıları, belge üretimi ve sözleşme–teklif fark kontrolü | Talep → teklif ≤ 2 iş günü; sözleşme–teklif farkı sıfır |
| Faz 2       | Adım 6–8: operasyon, finans eşleştirme, kapanış ve öğrenme; kanal fiyat karşılaştırması                                                   | Fatura edilmemiş ödeme sıfır; proje kapanışı ≤30 gün    |
| Faz 3       | Satış / pipeline modülü, banka entegrasyonu, çok acentalı SaaS açılışı                                                                    | Dış acentada canlı kullanım                             |

Faz 1’in ilk işi mevcut durumu ölçmektir: talep geliş saati → teklif gönderim saati. Başlangıç verisi olmadan iyileşme kanıtlanamaz.

# 13. Açık konular

| **\#** | **Konu**                                                                                                                              | **Sahibi**      |
|--------|---------------------------------------------------------------------------------------------------------------------------------------|-----------------|
| 1      | Müşteri bazında kurallar (kesin onay tanımı, kapora, özel maddeler)                                                                   | Acenta yönetimi |
| 2      | Muhasebe yazılımı (Mikro Yazılım, e-portal) API / veri aktarım desteği                                                                | Geliştirici     |
| 3      | Acenta sözleşme şablonunun hukuki kontrolü                                                                                            | Avukat          |
| 4      | OTA / toptancı fiyat verisine yasal erişim yöntemi                                                                                    | Geliştirici     |
| 5      | Takip süreleri (24/48 saat) ve saha ekstra limitleri                                                                                  | Acenta yönetimi |
| 6      | Geliştirme bütçesi ve MVP hedef tarihi                                                                                                | Acenta yönetimi |
| 7      | Tedarikçi link-formunun alan yapısı (kalem türü bazında)                                                                              | Geliştirici     |
| 8      | iPhone’da web uygulaması ile Face ID ve push bildirim desteğinin yeterliliği; yetersizse yönetici onayı için küçük bir iOS uygulaması | Geliştirici     |

# 14. Riskler

- **Onay darboğazı:** Kontrolün yöneticide yoğunlaşması hız hedefiyle çelişebilir; kişi bazlı yetki ve 6. ay gözden geçirmesiyle yönetilir.

- **Veri kalitesi:** Dağınık geçmiş veri temizlenmeden yüklenirse sistem eski hataları öğrenir.

- **Kanal verisi erişimi:** Otomatik fiyat çekme hukuki / teknik olarak engellenebilir.

- **Yapay zekâ okuma hataları:** Tedarikçi teklif / sözleşme okumalarında güven puanı düşük alanlar mutlaka insan doğrulamasından geçmelidir.

- **Otomasyon kayması:** Otomatiğe geçen işlerde hata fark edilmeden birikebilir; örneklem denetimi ve otomatik geri dönüş zorunludur.

- **KVKK:** Misafir kişisel verileri; SaaS aşamasında veri işleme sözleşmeleri ve veri yerleşimi gereklilikleri.

# 15. Arayüz ve kullanıcı deneyimi

Hedef: iPhone kullanır gibi rahat, şık ve sonuç odaklı. Sistemin ana nesnesi menüler değil, kullanıcıdan karar bekleyen işlerdir.

## Kararlar

- **Ana ekran — karar kutusu:** Yönetici uygulamayı açtığında yalnızca kendisinden karar bekleyen işleri kart kart görür (teklif onayı, sözleşme farkı, ödeme, akreditasyon, otomasyon önerisi). Her kartta tür, rozet (kural içinde / kritik / öneri), tek satır özet. Kart açılınca alt panelde detay, yapay zekâ notu ve tek ana eylem. Liste bitince “Her şey yolunda” ekranı.

- **Cihaz:** Yönetici telefondan (mobil öncelikli onay ekranları), ekip masaüstünden. (v0.5) Mobil: mağaza uygulaması (Capacitor, kapalı dağıtım) — docs/12 M-1, M-2.

- **Onay hareketi:** Tek dokunuş + Face ID. Para ve sözleşme onaylarında biyometrik doğrulama zorunlu; onay kaydı kim / ne zaman / hangi cihaz.

- **Bildirim:** Kritik olanlar anında (opsiyon bitimi, sözleşme riski, acil ödeme); rutin onaylar sabah ve akşam iki özet halinde.

- **Eylem dili:** Her kartta tek birincil eylem (“Face ID ile onayla”, “Revizyon talebini gönder”, “Akredite et”) + Düzelt + Reddet. Düzelt her zaman taslağı açar; düzeltme öğrenme verisidir.

## Masaüstü proje ekranı

- Üstte proje kimliği ve 0–8 adım ilerleme çubuğu; altında yapay zekâ uyarıları (opsiyon, eski belge).

- Hizmet kalemleri tablosu: seçili tedarikçi, teklif sayısı, alış, satış, değerlendirme rozeti (iyi fiyat / normal / geçmiş veri yok).

- Konaklama karşılaştırması: net fiyat, kanal fiyatı, avantaj yüzdesi, risk notu; aday tedarikçi açıkça işaretli.

- Sağ panel: beklenen / gerçekleşen kâr, marj ve markup ayrı, belge durumları (güncel / eski / bekliyor), son hareketler.

- Altta sabit “Bu projeye sor” alanı (yazı + ses).

## Yapay zekâ etkileşimi

- **Ses (v0.5):** Varsayılan kapalı; sunucu tarafı konuşma tanıma ile v0.6’da (docs/12 S-25).

- **Bağlamsal soru:** Her ekranda o ekranın bağlamını bilen soru alanı (ör. proje açıkken “bu müşteriyle geçen yıl hangi otelde kaça çalıştık?”).

- **Üslup öğrenme:** Taslak düzeltmelerinden otomatik öğrenir; aylık “üslubunda ne değişti” özeti.

- **Diller:** Yazışma taslakları ve belge okuma TR/EN/RU; arayüz TR + EN v0.6, sonra RU (docs/12 L-1).

Tıklanabilir prototip (telefon karar kutusu, haftalık rapor, masaüstü proje ekranı) bu dokümana eşlik eder; tüm veriler örnektir.

# 16. Kendini geliştiren yapı

Minimum insan gücü hedefine kademeli otomasyonla ulaşılır: sistem her işi onaya sunarak başlar, kanıt biriktikçe kendini otomatiğe terfi ettirmeyi önerir.

1.  **Otomasyon terfisi:** Bir iş türü belirli sayıda (ör. 20) düzeltmesiz onaylanırsa sistem “Artık otomatik yapayım mı?” diye sorar. Yönetici onaylarsa iş otomatiğe geçer. Bölüm 6’daki Yasak listesi hiçbir koşulda otomatiğe geçemez. (v0.5) Dışarıya giden mesajlar otomatiğe geçmez; terfi bunlarda yalnız “tek dokunuşla gönder / toplu kart” hızlandırması olarak uygulanır (docs/12 S-01).

2.  **Örneklem denetimi:** Otomatiğe geçen işlerin yaklaşık 20’de 1’i rastgele seçilip yöneticinin kontrolüne gelir.

3.  **Otomatik geri dönüş:** Otomatik bir işte hata tespit edilirse o iş türü kendiliğinden yeniden onay moduna döner ve yöneticiye bildirilir.

4.  **Geri bildirim = düzeltme:** Ekstra tıklama yok; kullanıcının taslak, fiyat, eşleşme veya sınıflandırmada yaptığı her düzeltme öğrenme verisidir.

5.  **Kural önerisi:** Yapay zekâ veriden yeni kural önerebilir (ör. “Bu otel Ocak–Şubat’ta ortalama %18 avantaj veriyor, bu dönem marj kademesini yükselteyim mi?”). Her öneri dayandığı veriyi gösterir; yalnızca yönetici onayıyla yürürlüğe girer.

6.  **Haftalık gelişim raporu (tek ekran):** Talep→teklif süresi (hedefe karşı), düzeltme oranı ve trendi, kazanılan/kaybedilen teklifler ve kayıp nedenleri, otomatik iş sayısı ve denetim sonucu, yansıtılmayan fiyat farkı toplamı, bekleyen kural/otomasyon/kontrol listesi önerileri, üslup güncellemesi.

7.  **Yetki devri gözden geçirmesi:** 6. ayda kişi bazlı yetki verisiyle hangi onayların ekibe veya otomasyona bırakılacağı değerlendirilir.

# 17. Mühendislik sorularına cevaplar

Aşağıdaki cevaplar acenta yönetimi tarafından onaylanmıştır. Yapay zekâ / ürün tarafının tavsiyesi ile kararlaştırılan maddeler belirtilmiştir.

## 1. Kişi bazlı onay yetkileri ve vekâlet

- Onay yetkisi sabit tutar eşiğine göre değil, kişiye göre verilir (Bölüm 4). Seviyeyi yalnızca Admin değiştirir.

- **Clerk:** Yetki seviyesine göre teklif gönderebilir; aday tedarikçi kaydı açar, fiyat alabilir; konfirmasyon, sözleşme, ödeme ve akreditasyon yetkisi yoktur.

- **Finance:** Fatura–ödeme eşleştirmesi, müşteri faturası taslağı, mutabakat; ödeme talebi oluşturur, onaylamaz.

- **Saha sorumlusu:** Ekstra harcamada kalem başı 5.000 TL, proje toplamı 15.000 TL’ye kadar bağımsız karar; her durumda müşteri onayı kaydı zorunlu. Üstü Admin / vekil onayı.

- **Vekâlet:** Admin ulaşılamazken, Admin’in tarih aralığıyla atadığı vekil onay verir. Vekil ödeme ve sözleşme onaylayabilir; tedarikçi akreditasyonu ve kural / eşik / yetki değişikliği Admin’de kalır. Vekil onayları ayrıca işaretlenir.

## 2. Müşteri teklifi ve kesin onay

- Kesin onay tanımı, kapora ve özel maddeler müşteri kartında, müşteri bazında tanımlanır.

- **Varsayılan (tanımsız / yeni müşteri):** imzalı onay veya PO şart; kapora yok. Güven oluştukça müşteri kartında gevşetilir (ör. online onay yeterli).

- Kapora alınmayan müşteride tedarikçi ön ödeme istiyorsa Adım 5 karşılıklı koşul riski olarak risk tutarıyla yöneticiye gelir.

## 3. Fiyatlandırma ve marj

- %25 ve tüm kademe oranları maliyet üzerine markup’tır. Kademe tablosu Bölüm 9’dadır.

## 4. Hizmet kalemleri, paket ve fatura

- **Alış ve satış bağımsızdır.** Tedarikçinin teklif biçimi (paket / kalem) satış biçimini belirlemez: paket alış kalem kalem, kalem alış paket olarak satılabilir. Sistem içte her zaman kalem bazında alış / satış / kâr tutar.

- **Yalnız satış kalemi (acenta katma değer kalemi):** Tedarikçinin ücretsiz verdiği hizmet (ör. salon kirası, ses-ışık sistemi) müşteriye fiyatlandırılabilir: alış 0, satış acenta belirler. Kanal kademe tablosu uygulanmaz; sistem geçmiş satış fiyatlarını önerir. Sözleşme kontrolünde hata sayılmaz, “katma değer kalemi” olarak işaretlenir.

- Her kalemin kendi tedarikçisi ve tedarikçi faturası vardır; müşteriye tek fatura kesilebilir (paket veya kalem dökümlü).

## 5. Tedarikçi teklif bağlantısı

- RFQ son tarihine kadar açık; sonrasında opsiyon süresince salt okunur.

- Son tarihe kadar revize edilebilir; her revizyon yeni teklif sürümüdür, eskisi silinmez.

- PDF / Excel / görsel ek yüklenebilir.

- Proje kaybedilince, tedarikçi elenince veya ekip iptal edince kapanır.

## 6. RFQ ve pazarlık kuralları

- 3–5 tedarikçi, 24 / 48 saat takip, en fazla 3 pazarlık turu varsayılandır. Ekip gerekçe yazarak değiştirebilir (ör. acil talepte 12 / 24 saat, tek tedarikçili talepte 1 RFQ); gerekçe kayda geçer ve haftalık raporda görünür.

## 7. Saha ekstra harcamaları

- Limitler madde 1’de. Müşterinin yazılı onayı: saha sorumlusu kalemi panele girer, müşteri temsilcisine SMS / WhatsApp ile onay linki gider, tek dokunuşla onaylar; kişi, zaman ve tutar kaydedilir.

## 8. Sözleşme ve muhasebe

- Şablon: acenta şablonu öncelikli, tedarikçi isterse onunki; sistem her durumda fark kontrolü yapar. Acenta şablonu avukat kontrolünden geçecektir.

- İmza: kurucular + yetkilendirilmiş ekip, yönetici onayından sonra; ıslak imza + tarama.

- Muhasebe: Mikro Yazılım (e-portal). Müşteri faturasını sistem taslak olarak hazırlar, muhasebe Mikro’da keser. Veri aktarım yöntemi geliştirici tarafından araştırılacak; ilk fazda Excel dışa aktarımı + banka ekstresi yükleme.

## 9. Misafir verilerinin saklanması (KVKK)

- Acenta hedefi: misafir verisinin sonraki etkinliklerde yeniden kullanılması.

- KVKK m.4, kişisel verilerin ilgili mevzuatta öngörülen veya işlendikleri amaç için gerekli süre kadar saklanmasını zorunlu tutar; süresiz saklama bu ilkeyle çelişir. Ürünün SaaS olarak satılabilmesi için varsayılanın uyumlu olması gerekir.

- **Uygulanacak model (rıza bazlı):** Rooming list formunda misafire “bilgilerimin sonraki etkinliklerde kullanılmasına izin veriyorum” açık rıza kutusu sunulur. Rıza verenin verisi saklanır ve yeniden kullanılır; rıza her an geri alınabilir. Rıza vermeyenin verisi yasal saklama süresi dolunca anonimleştirilir.

- Yasal saklama süreleri ve aydınlatma metni avukat tarafından belirlenecek; sistem süreleri kural tablosundan okur. Rıza durumu misafir kaydında ayrı alan olarak tutulur.

## 10. Başarı metriklerinin ölçümü

- **Teklif süresi hedefi:** varsayılan 2 iş günü; proje bazında ekip gerekçeyle değiştirebilir.

- **Başlangıç:** talebin sisteme kaydı. **Bitiş:** müşteri teklifinin gönderimi. **Sayım:** mesai saatleri.

- **Müşteri bekleme süresi** (eksik bilgi yanıtı vb.) ayrı satırda raporlanır; gecikmenin kaynağı görünür.

- **Müşteriyi hızlandırma mekanizmaları:** eksik bilgi sorularında yanıt tarihi, kısa teklif opsiyonu, otomatik takip hatırlatmaları.

- **Finans kapanışı:** esas tarih etkinliğin bitiş tarihi; +30 gün içinde kapanmayan proje yöneticiye uyarı.

# 18. Mühendise açık sorular

Ürünün sağlam kurulması için aşağıdaki soruların teknik cevabı ve önerisi beklenmektedir.

1.  **Mobil:** iPhone’da web uygulaması (PWA) ile Face ID onayı ve güvenilir push bildirimi yeterli mi? Değilse yönetici onay ekranları için küçük bir iOS uygulaması önerisi ve maliyeti.

2.  **Yapay zekâ ve KVKK yurt dışı aktarım:** Misafir ve müşteri kişisel verileri yurt dışındaki bir dil modeli API’sine gönderilecekse hukuki dayanak ne olacak? Maskeleme / takma ad (pseudonymization) ile modele kişisel veri gitmeden çalışılabilir mi?

3.  **Model seçimi:** Belge okuma, Türkçe / İngilizce / Rusça taslak yazma ve ayıklama için hangi modeller; proje başına tahmini yapay zekâ maliyeti.

4.  **Mikro Yazılım (e-portal):** API, e-fatura XML veya Excel dışa aktarımından hangisi mümkün? Fatura ve cari verisi okunabilir mi, yazılabilir mi?

5.  **Kanal fiyatları:** OTA / toptancı fiyatlarına kullanım şartlarını ihlal etmeden erişim yolu (resmi API, iş ortaklığı, manuel giriş yardımı).

6.  **E-posta:** Ekip üyelerinin kendi adresinden gönderim ve gelen yazışmanın projeye bağlanması için entegrasyon (Google Workspace / Microsoft 365 / IMAP) ve yetkilendirme modeli.

7.  **WhatsApp Business API:** Sağlayıcı önerisi, maliyet, mevcut numaranın kullanılabilirliği, şablon mesaj onay süreci.

8.  **Sesli komut:** Türkçe konuşma tanıma doğruluğu ve servis önerisi; gürültülü ortamda (araç, saha) performans.

9.  **Belge okuma doğruluğu:** Hedef doğruluk oranı, test veri seti (geçmiş teklif / sözleşme / fatura örnekleri) ve güven puanı eşiklerinin nasıl belirleneceği.

10. **Tedarikçi linki güvenliği:** Tahmin edilemez token, süre sınırı, tek projeye / kaleme yetki, kötüye kullanım ve yönlendirme (phishing) önlemleri.

11. **Çok kiracılı izolasyon:** Satır düzeyi güvenlik test stratejisi; bir acentanın verisinin diğerine sızmadığının nasıl kanıtlanacağı.

12. **Otomasyon terfisi:** İş türü bazında sayaç (ör. 20 düzeltmesiz onay), örneklem denetimi (1/20) ve otomatik geri dönüşün veri modeli ve arayüzü.

13. **Değişiklik yayılımı:** Bir veri değiştiğinde bağlı belgeleri “eski” işaretleyen bağımlılık modeli nasıl kurulacak?

14. **Yedekleme ve süreklilik:** Yedekleme sıklığı, geri dönüş süresi, erişilebilirlik hedefi; veri merkezinin konumu (yurt içi / yurt dışı).

15. **Rıza yönetimi:** Misafir açık rızasının toplanması, saklanması, geri alınması ve süre sonunda otomatik anonimleştirmenin teknik tasarımı.

16. **Saha çevrimdışı çalışma:** Etkinlik mekânında internet zayıfsa saha paneli çevrimdışı kayıt alıp sonra senkronize edebilir mi?

17. **Maliyet ve takvim:** Faz 1 için ekip, süre, aylık altyapı + yapay zekâ işletme maliyeti tahmini; SaaS aşamasında acenta başına maliyet.

# 19. Mühendislik tarafından beklenen sonraki teslimatlar

1.  **Veri modeli:** Proje, hizmet kalemi, tedarikçi, teklif sürümü, rezervasyon, belge versiyonu, finans hareketi ve kural tabloları; çok kiracılı izolasyon ile.

2.  **Yapay zekâ yetki matrisi:** Bölüm 6’daki listenin işlem bazında teknik karşılığı (hangi servis, hangi izin, hangi onay ekranı).

3.  **Doğruluk ölçümü:** Belge okuma doğruluğu, güven puanı eşikleri, test veri seti ve hata kayıt yöntemi.

4.  **Faz 1 teknik planı:** Mimari, entegrasyon sırası, tahmini süre ve maliyet.

5.  **Otomasyon terfi mekanizması:** İş türü bazında sayaç, örneklem denetimi ve otomatik geri dönüşün teknik tasarımı.

6.  **Mobil karar:** iPhone’da web uygulaması mı, yönetici için küçük iOS uygulaması mı (Face ID + push).

# 20. v0.5 iş kuralları (yeni)

22 Kasım 2026 soru turlarında ürün sahibi tarafından verilen kararlar. Bölüm 21’deki uzlaştırmayla birlikte okunmalıdır.

## 20.1 Teklif para birimi

- Seçim sırası: (1) müşteri kartında tercih edilen para birimi varsa o; (2) yoksa proje maliyetinin **%60 veya fazlası** hangi para birimindeyse o; (3) hiçbiri %60’a ulaşmıyorsa teklif **iki parçaya bölünür**: TL kalemler ve EUR (veya ilgili döviz) kalemler.

- Bölünmüş teklif yeni bir yapı gerektirir (mevcut \`quotes.currency\` tek para birimi taşır): aynı teklifte para birimi bazında alt toplamlar, her parçanın kendi kuru ve kur politikası.

- Projenin ana para birimi acenta ayarından gelir (docs/12 S-19); teklif para birimi bundan bağımsızdır.

## 20.2 Kur

- **Kur kaynağı:** TCMB döviz satış kuru otomatik çekilir + sabit **%1 banka farkı** (kural tablosunda, Finance değiştirebilir). Her teklifte kaynak, tarih ve uygulanan fark kayıtlıdır.

- **Kur tamponu (+%3) — öneri olarak:** Sistem şu durumlarda satışçıya +%3 kur payı **önerir**; uygulanması satışçının seçimidir ve teklif onay kartında görünür: (a) teklif para birimi maliyet para biriminden farklıysa, (b) bölünmüş teklif müşteri isteğiyle tek para birimine birleştirilirse, (c) etkinlik tarihi teklif tarihinden **90 günden uzaksa**.

- Kur payı müşteriye gösterilmez (docs/12 S-07 ile aynı). \`quoteFxBufferDefault\` = 0 kalır; öneri ayrı bir kural alanıdır (ör. \`quoteFxBufferSuggestion\` = 0,03).

- Kur riskini acentanın üstlendiği projede güncel kur, teklif kurunu %3’ten fazla aşarsa proje kârı yeniden hesaplanır ve karar kartı oluşur.

## 20.3 İptal ve attrition cezası

- Tedarikçi iptal / attrition koşulları **yapılandırılmış ceza takvimi** olarak tutulur (ör. etkinliğe 30+ gün %0 · 15–30 gün %50 · \<15 gün %100; kişi düşmede serbest oran + ceza oranı). Bugün bu alanlar serbest metindir (\`cancellation_terms\`, \`attrition_terms\`).

- Kaynak: tedarikçi link formunda yapılandırılmış alan; form kullanılmazsa yapay zekâ metinden takvim çıkarır, **ekip doğrular**. Doğrulanmamış takvimden ceza hesaplanmaz.

- Müşteri iptal ederse veya kişi sayısını düşürürse sistem tedarikçi cezasını hesaplar ve müşteriye yansıtılacak tutarı önerir; karar yöneticinindir.

- Müşteri teklifinde iptal maddesi yoksa (müşteri kuralı) sistem ceza tutarını gösterir; ne yapılacağına yönetici karar verir.

- Allotment altyapısı (docs/12 K-12) mevcut kalır; acenta şu an kontenjanlı çalışmamaktadır.

## 20.4 Marj, markup ve kanal avantajı

- **Alt sınır / blok yok.** v0.3’teki “hedef altı marj bloklanır” kuralı ve \`targetMarginMin\` blok mantığı kalkar.

- **Hedef:** proje toplamında **%15 markup** (maliyet üzerine; kural tablosunda). Satışçı kalem kalem daha az veya daha çok markup girebilir.

- **Renkli uyarı (proje toplam markup’ı):** %15 ve üstü yeşil · %10–15 açık sarı · %5–10 sarı · %5’in altı kırmızı. Hedefin altında gerekçe zorunludur.

- **Kanal avantaj tablosu** fiyatı belirlemez: kanal fiyatına göre avantaj satışçıya bilgi olarak gösterilir. “İyi fiyat” eşiği %15 avantaj olarak kalır.

- Yalnız satış kalemi (acenta katma değer kalemi, Bölüm 17.4) bu hesapta yer alır.

## 20.5 Onay kuralları

- **Müşteri teklifi:** her zaman yönetici veya vekil onayı; **her teklifte Face ID**. Kişi bazlı yetki tekliflere uygulanmaz; diğer işlerde (RFQ, eksik bilgi sorusu, saha vb.) devam eder.

- **Marj istisnası:** ayrı bir Face ID kapısı değildir; teklif onay kartının içinde renk + gerekçe olarak görünür (\`margin_override\` biyometri listesinden çıkar, teklif onayı zaten Face ID’li).

- **Pazarlık mesajı:** bu yetkiyi kazanmış ekip üyesi kendisi onaylar; pazarlık sonucu proje markup’ı %15’in altına iniyorsa onay yöneticiye gider.

- **Dış mesaj:** otomatik dış mesaj yoktur; RFQ hatırlatması dahil her dış mesaj hızlı onaydan geçer (docs/12 S-01 ile uyumlu; Bölüm 6 “tek dış istisna” kaldırıldı).

## 20.6 Tedarikçi akreditasyonu

- Tedarikçi kaydına alanlar: vergi dairesi + vergi no, fatura unvanı ve adresi, banka bilgisi (IBAN), muhatap kişi (ad, telefon, e-posta), imza yetkilisi.

- Eksik alanlar **yalnız uyarıdır** (yeni ve mevcut tüm tedarikçiler); akreditasyon kararı yalnız yöneticinindir. Ödeme talebi anında banka bilgisi yine zorunludur.

## 20.7 Kontrat fiyatı ve yıllık hacim

- Kontrat fiyatı yalnız **bütçe öngörüsü** sağlar. Teklife girmeden önce satışçı otelden teyit almak zorundadır; RFQ atlanmaz. RFQ’da kontrat fiyatı referans olarak görünür (“kontrat fiyatımız geçerli mi?”).

- Tedarikçi bazında yıllık hacim (oda-gece, ciro) ve hedef takip edilir; pazarlık taslağında argüman olarak kullanılır (“bu yıl sizinle X oda-gece”).

## 20.8 Kurumsal müşteri

- **PO:** müşteri kartında “PO zorunlu” ise PO numarası girilmeden müşteri fatura taslağı oluşmaz.

- **Tedarikçi kaydı belgeleri:** acentanın müşteriye verdiği belgeler (etik / gizlilik sözleşmesi, vergi levhası vb.) müşteri bazında, son geçerlilik tarihiyle; süresi dolunca uyarı.

- **Vade:** müşteri kartında vade (30 / 60 / 90 gün); gecikmede kademeli hatırlatma (ekip, sonra yönetici) — hatırlatma mesajları hızlı onayla gider.

- **Uyum kuralları:** müşteri talep ederse satışçı müşteri kartına kural seti ekler (ör. kişi başı harcama limiti, refakatçi yasağı); sistem teklif ve operasyonda ihlal uyarısı verir. Hazır, zorunlu kural seti yoktur.

## 20.9 Prim

- Prim kurallarını yönetici tanımlar. Taban: **tahsil edilmiş gerçekleşen kâr**. Bir projede çalışan kişilerin pay oranlarını proje açılışında yönetici girer.

- Prim hesapları ve hakedişler **yalnız acenta sahibi / yönetici** (ve salt okuma mali müşavir) tarafından görülür; primi alacak kişi dahil kimse göremez.

- Yönetici primi verip vermemeye karar verir ve verdiği primleri **aynı panelden onaylar**; onaylanan prim kesinleşir ve denetim kaydına girer.

- docs/12 S-11 \`showEstimatedBonus\` (satışçının tahmini primini görmesi) bu acenta için kapalıdır; özelliğin SaaS’ta diğer acentalara açık kalıp kalmayacağı Bölüm 23’te sorulmuştur. Satışçı kendi hazırladığı projenin kârını görebilir.

## 20.10 Etkinlik sonrası müşteriye

- **Etkinlikten 1 gün sonra:** teşekkür mesajı + 3 soruluk anket (bugün kapanışta gidiyor; zamanlama değişir).

- **Etkinlik özet raporu:** saha paneline yüklenen fotoğraflar + check-in sayıları + gerçekleşen program; yapay zekâ derler, yönetici onaylar.

- **Harcama özeti:** bütçe ve gerçekleşen satış (müşteri tarafı); alış / kâr bilgisi asla yer almaz.

- **Gelecek etkinlik hatırlatması:** tekrar eden etkinlik olarak işaretlenen projelerde, bir sonraki dönemden 3–4 ay önce ekibe görev + müşteriye taslak (hızlı onay).

## 20.11 Kapsam

- **Yurt dışı etkinlik (outbound MICE): Faz 1’den itibaren** — yabancı tedarikçi, çoklu döviz, yurt dışı hizmet vergilendirmesi (kurallar mali müşavirden alınacak).

- **Etkinlik programı:** saat saat akış + konuşmacı / moderatör kaydı; konuşmacı ulaşım ve konaklaması kalemlere bağlanır.

- **Kongre kaydı / yaka kartı / abstract:** Faz 2–3 (docs/12 S-04’teki v0.5-B planı ertelenir).

- **Uçak bileti:** kurulumda acentaya “IATA’nız var mı?” sorulur. IATA’sız acenta: bilet, IATA’lı iş ortağından tedarikçi kalemi. IATA’lı acenta için GDS / NDC bilet kesimi: **Faz 3** (docs/12 S-16’daki v0.5-C ertelenir).

- **Resmi tatiller:** Türkiye resmi tatilleri (arife yarım günleri dahil) her yıl otomatik yüklenir; yönetici ek gün ekleyebilir.

## 20.12 SaaS ve veri

- **Fiyat modeli:** kullanıcı başı aylık + yapay zekâ kullanım paketi (docs/12 S-21 ile uyumlu).

- **Açılış:** kendi acentamızda 6 ay kanıtlandıktan sonra.

- **Yeni acenta boş kurallarla başlar**; kurucu acentanın kuralları, kontrol listesi ve şablonları paylaşılmaz.

- **Kendi verimiz:** yaklaşık 20.000 kayıtlık tedarikçi / tesis / kişi / firma verisi **v0.6’da** kendi acentamıza (mevcut ilk yükleme altyapısıyla, temizlenerek) yüklenecek.

- **Veri havuzu (sonra):** SaaS açılışında, avukat görüşünden sonra. Havuzda yalnız **tedarikçi / tesis bilgisi** yer alır — müşteri / firma bilgisi asla. Kullanan acenta ek ücret öder; kategori bazlı, sonuç sayısı sınırlı arama; toplu liste, dışa aktarım ve kayıt sayısı görünmez. Kalite: platform düzenli günceller + acenta geri bildirimi. Acentaların kendi verisinin havuza katkısı KVKK değerlendirmesinden sonra kararlaştırılacak. Havuzdaki kişi iletişim bilgilerinin paylaşımı avukat onayı olmadan açılmaz.

## 20.13 Güvenlik ve kullanıcılar

- **Giriş:** Google / Microsoft hesabıyla (SSO) + Face ID / parmak izi; kurumsal hesap varsayılanı (docs/12 S-09).

- **Mali müşavir / dış finans yöneticisi:** salt okuma rolü — finans + prim; değişiklik yapamaz; her erişim denetim kaydında.

- **Ayrılan ekip üyesi:** tek tıkla hesap kapanır, oturumlar düşer, projeler ve tedarikçi yazışmaları devredilir (docs/12 K-04/K-05 devir-teslim akışı ile uyumlu).

- **Saha rolü** finansal bilgi görmez; **rıza vermeyen misafir verisi** geçici olarak 730 gün, avukat teyidiyle güncellenir.

# 21. docs/12 ile uzlaştırma (29 Kasım 2026)

Aynı dönemde iki ayrı oturumda alınan kararlar arasındaki çakışmalar ve ürün sahibinin nihai kararı:

| **Konu**                             | **docs/12 (kodda)**                               | **Ürün sahibi oturumu (22.11)** | **Nihai karar (29.11)**                                                  |
|--------------------------------------|---------------------------------------------------|---------------------------------|--------------------------------------------------------------------------|
| Ana para birimi                      | S-19: acenta seçer (TL/EUR/USD)                   | EUR kalsın                      | Kod geçerli: acenta seçer                                                |
| Kur payı                             | F-1: varsayılan %0, teklif bazında                | TCMB + %1, 3 durumda +%3        | TCMB + %1 banka farkı her zaman; +%3 yalnız öneri (20.2)                 |
| Kongre kayıt / yaka kartı / abstract | S-04: v0.5-B                                      | Faz 2–3                         | Faz 2–3                                                                  |
| Ses                                  | S-25: kapalı, v0.6                                | Sesli not + komut açık          | Kod geçerli: kapalı, v0.6                                                |
| Müşteri adı                          | S-08: yönetici istisna açabilir                   | Her zaman gizli                 | Kod geçerli: varsayılan gizli, yönetici istisna açar                     |
| Prim görünürlüğü                     | S-11: acenta açarsa satışçı tahmini primini görür | Kimse göremez                   | Yalnız sahibi / yönetici görür ve aynı panelden onaylar (20.9)           |
| Uçak / GDS                           | S-16: v0.5-C                                      | Faz 3                           | Faz 3                                                                    |
| Acentalar arası veri                 | S-24: kıyas v0.7, önce hukuk                      | Ücretli veri havuzu             | Kendi veri yüklemesi v0.6; havuz SaaS açılışında, avukat sonrası (20.12) |
| Otomatik dış mesaj                   | S-01: yok, hızlı onay                             | Yok, RFQ hatırlatması dahil     | Uyumlu                                                                   |
| Allotment                            | S-03: çekirdek uygulandı                          | Şimdilik çalışmıyoruz           | Uyumlu: altyapı kalır, kullanılmaz                                       |

# 22. Ana çatı değişiklikleri (ürün sahibi onaylı)

Aşağıdaki maddeler CLAUDE.md “ana çatıyı sormadan bozma” kapsamındadır ve ürün sahibi tarafından onaylanmıştır:

1.  **Ana çatı 5 (biyometri kapsamı):** \`margin_override\` ayrı biyometrik kapı olmaktan çıkar; müşteri teklifi onayında Face ID her seferinde kalır.

2.  **Ana çatı 6 (AI ve dış mesaj):** RFQ hatırlatması dahil hiçbir dış mesaj otonom gitmez (\`supplier_rfq_reminder\` istisnası kaldırılır; worker kart oluşturur).

3.  **Yetki modeli (Bölüm 4):** kişi bazlı yetki müşteri tekliflerine uygulanmaz; teklif her zaman yönetici / vekil onayında.

4.  **Marj kuralı:** hedef altı blok kalkar; yerine %15 markup hedefi + renkli uyarı + gerekçe.

5.  **Ana çatı 7:** docs/12 S-19 değişikliği (acenta ana para birimi seçer) ürün sahibince teyit edilmiştir.

6.  **Ana çatı 2 (gelecek):** veri havuzu, kiracı izolasyonunun kontrollü bir istisnası olacaktır; v0.5’te uygulanmaz, mimari hazırlık sorulmuştur (Bölüm 23).

# 23. Mühendise v0.5 soruları

1.  **Bölünmüş teklif:** Tek teklifte iki para birimi (alt toplamlar, iki kur politikası, müşteri onay sayfası, PDF) için önerilen veri modeli ve mevcut \`quotes.currency\` ile geriye uyumluluk.

2.  **TCMB kuru:** Otomatik çekim kaynağı, saat, tatil / hafta sonu davranışı; banka farkının uygulanacağı yer (kur tablosu mu, teklif politikası mı?).

3.  **Ceza takvimi:** Yapılandırılmış iptal / attrition şeması; yapay zekâ okumasının doğrulama ekranı; müşteri ceza yansıtma önerisinin hesap kuralı.

4.  **Prim paneli:** Yalnız sahibi / yönetici + mali müşavir görünürlüğü, onay ve kesinleştirme akışı, denetim izi. \`showEstimatedBonus\` SaaS’ta diğer acentalara açık kalsın mı, kaldırılsın mı — teknik maliyeti.

5.  **Marj renk eşikleri** ve hedef %15’in kural tablosuna taşınması; mevcut \`targetMarginMin\` testlerinin güncellenmesi.

6.  **Akreditasyon alanları:** yeni alanlar, ilk yükleme şablonuna eklenmesi, ödeme anında IBAN zorunluluğu.

7.  **Yurt dışı Faz 1:** yabancı tedarikçi, çoklu döviz ve yurt dışı vergilendirme için ek süre ve kapsam tahmini; mali müşavirden hangi kuralların istenmesi gerektiği listesi.

8.  **Program modülü:** saat saat akış + konuşmacı / moderatör modeli ve kalemlerle bağlantısı.

9.  **Etkinlik sonrası:** anket zamanlamasının etkinlik bitiş tarihine bağlanması; özet rapor ve harcama özetinde alış / kâr sızıntısının engellenmesi; tekrar eden etkinlik işareti ve hatırlatma.

10. **SSO:** Google / Microsoft girişinin mevcut e-posta + şifre ve WebAuthn ile birlikte nasıl çalışacağı; mobil uygulamada davranış.

11. **Mali müşavir rolü:** salt okuma rolünün RLS ve görünürlük katmanında tanımı.

12. **Kurumsal müşteri:** PO zorunluluğu, müşteri belgeleri ve son geçerlilik takibi, vade hatırlatma kartları.

13. **Kontrat fiyatı:** RFQ’da “kontrat fiyatımız geçerli mi?” referansı; kontrat fiyatının yalnız öngörü olarak kalması (docs/12 K-11’de kontrat fiyat sınıfını belirleyebiliyor — bu davranış korunacak mı?).

14. **Resmi tatil kaynağı:** Türkiye resmi tatillerinin ve arife yarım günlerinin otomatik yüklenmesi için güvenilir kaynak.

15. **20.000 kayıtlık veri yükü (v0.6):** mevcut ilk yükleme altyapısının bu hacim ve veri türleri (kişi / firma dahil) için yeterliliği; temizleme ve mükerrer birleştirme önerisi.

16. **Veri havuzu mimarisi (ileride):** kiracı izolasyonunu bozmadan ayrı havuz şeması, sorgu limiti, kazıma koruması ve ücretlendirme için ön tasarım; KVKK açısından avukata sorulacak sorular listesi.

17. **Kapsam ve takvim:** v0.5 kararları (kongre ve GDS ertelemesi dahil) sonrası güncel v0.5 süre tahmini ve sıralama.
