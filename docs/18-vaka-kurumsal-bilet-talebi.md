# Vaka çalışması — Kurumsal müşteride tek bir uçak bileti için e-posta zinciri

> Gerçek bir yazışmadan anonimleştirildi. Kişi, şirket ve marka adları, telefon ve adresler çıkarıldı; roller ve süreler korundu.
> Amaç: aynı işi **insan emeğini sıfıra yakın** indirerek yapan akışı tasarlamak ve ana çatıyla (CLAUDE.md) nerede çeliştiğini
> ürün sahibine sormak. Durum: **tasarım onaylandı** (Ç-1 A, Ç-2 A, Ç-3 A — docs/12 T-1…T-3); Faz A kodu henüz yazılmadı.

## 1. Ne oldu? (zaman çizelgesi)

Kurumsal müşteri: hızlı tüketim ürünleri ithalat/dağıtım şirketi. Acenta: müşterinin seyahatlerini yöneten seyahat acentası.

| # | Gün / saat | Kimden → Kime | İçerik | Sonuç |
|---|---|---|---|---|
| 1 | G1 08:18 | Bölge müdürü (Yolcu-1) → Pazarlama asistanı (seyahat sorumlusu) | "23'ünde sabah gidiş akşam dönüş; Yolcu-2 İzmir'den, ben Ankara'dan" | Asistan **izinli** → iş durur |
| 2 | G1 09:19 | Yolcu-1 → Satış koordinatörü | "Asistan izinli, yardımcı olur musunuz?" (1 nolu e-posta iletilir) | İş el değiştirir |
| 3 | G1 09:50 | Satış koordinatörü → Ürün müdürü | Aynı talep, üçüncü kez yazılır | İş yine el değiştirir |
| 4 | G1 10:35 | Ürün müdürü → Satış koordinatörü | "Saat tercihiniz var mı?" | **Eksik bilgi** sorusu; cevap gelmez |
| — | G1 → G7 | — | 6 gün sessizlik | Fiyat/koltuk riski büyür |
| 5 | G7 09:15 | Yolcu-2 → Ürün müdürü + asistan | "Bilet bize ulaştı mı bilmiyorum; dönüşü İzmir yerine başka yere istiyorum" — yeni rota: İzmir→İstanbul (sabah), İstanbul→Gaziantep 20:45, 2 gün sonra Gaziantep→İzmir 22:45 | Talep **değişti** (gidiş-dönüş → 3 bacaklı yolculuk); **durum görünmüyor** |
| 6 | G9 13:04 | Satış koordinatörü → Ürün müdürü + Yolcu-2 + asistan | "Bilet ektedir, gerekli revize için desteğini rica ederiz" | Bilet kesilmiş, şimdi **revizyon** |
| 7 | G9 | Asistan → Acentadaki ekip arkadaşı | "Desteğinizi rica ederim" (tüm zincir altta) | Acenta işi **5. el** olarak, 9 gün sonra, yolculuktan 5 gün önce alır |
| 8 | sonra | Acenta → asistan → … → yolcu | Revize bilet aynı zincirle geri döner | Tahminen 3–4 e-posta daha |

**Sayılar (yalnız tek bir talep için):** 7 e-posta (dönüşle ~10–11), 6 kişi, 9 gün, 1 değişiklik, 0 durum görünürlüğü.
Acentanın işi aldığı an: 9. gün. Kendi işi (bileti kesmek / revize etmek) muhtemelen 10–15 dakika.

## 2. Asıl sorun ne? (kök nedenler)

1. **Talep tek kişiye bağlı.** Seyahat sorumlusu izinli olunca talep kişiden kişiye iletildi; her iletimde talep yeniden yazıldı.
2. **Talep yapılandırılmamış.** "Sabah gidiş akşam dönüş" bir bilet talebi için yetmez: kimlikteki tam ad, telefon, saat aralığı,
   bagaj, masraf merkezi, onaycı yok. Eksik bilgi sorusu (#4) cevapsız kaldı ve 6 gün kaybedildi.
3. **Durum görünmüyor.** Yolcu "bilet bize ulaştı mı bilmiyorum" diye yazıyor; kimse kimin üzerinde olduğunu bilmiyor.
4. **Değişiklik serbest metinle geliyor.** Rota değişikliği e-postanın ortasında; bacaklar, tarih ve saat elle yeniden çıkarılıyor.
5. **Onay ile uygulama aynı kanalda.** Müşteri içinde "bu yolculuk onaylı mı?" sorusu e-posta zincirinde örtük kalıyor.
6. **Teslim de aynı zincirle.** Bilet yolcuya ancak zincir geri sarılarak ulaşıyor; her halka gecikme ve kayıp riski.
7. **Zaman riski.** Bekleyen her gün fiyat artışı ve koltuk kaybı demek; bilet saat sınırı (TTL) kimsenin takvimine düşmüyor.
8. **Kişisel veri dağılıyor.** Her e-postada imza blokları, cep telefonları, yolcu bilgileri onlarca kutuya kopyalanıyor (KVKK).

Sonuç: işin kendisi 10–15 dakika; **etrafındaki koordinasyon 9 gün ve 6 kişi.** Sıfırlanması gereken bu koordinasyon.

## 3. Hedef akış — "talep eden kişi tek kez yazar, gerisi sistemde akar"

### 3.1 Müşteri tarafı (müşteride kimse "aracı" olmaz)

**A. Talebin tek girişi.** Müşteriye özel kalıcı bir **Seyahat talebi bağlantısı** (ör. `app.worldmiceclub.com/s/<müşteri-kodu>`) ve
özel bir e-posta adresi (ör. `seyahat+<müşteri-kodu>@...`). Yolcu talebini **kendisi** yazar ya da mevcut e-postasını bu adrese
iletir; WhatsApp numarası da aynı kutuya düşer. Seyahat sorumlusu izinliyse hiçbir şey değişmez, çünkü talep zaten kişiye değil
müşteri hesabına gelir.

**B. Yapay zekâ talebi forma çevirir.** "23'ünde sabah gidiş akşam dönüş; Yolcu-2 İzmir'den, ben Ankara'dan" →
2 yolcu × 2 bacak, tarih, "sabah / akşam" saat pencereleri. Yolcu profilleri (kimlikteki ad, doğum tarihi, telefon, sadakat
numarası, koltuk/bagaj tercihi) **bir kez** kaydedilir ve tekrar sorulmaz. Profiller misafir verisi gibi şifreli tutulur (ana çatı 9).

**C. Eksik bilgi anında ve tek seferde sorulur.** Form, eksik alanı talep ekranında hemen gösterir ("dönüş saati aralığı?") ve yolcu
cevaplayana kadar talep "yolcuda bekliyor" olarak görünür. Bugünkü 6 günlük sessizliğin yerini 1 dakikalık bir form alır.

**D. Müşterinin seyahat politikası (bir kez ayarlanır).** Müşteri başına kurallar: ekonomi sınıfı, tavan fiyat, tercih edilen
havayolları, gidiş-dönüş saat pencereleri, onay gereken durumlar (ör. tavanı aşan bilet, uluslararası uçuş, son 48 saat).
Politika içindeki talep müşteri tarafında **onay beklemez**; politika dışı talep müşterinin onaycısına tek dokunuşluk bir karta
düşer (bağlantı veya WhatsApp).

**E. Durum her an görünür.** Aynı bağlantıda canlı durum: *alındı → seçenek hazır → kesildi → e-bilet*. "Ulaştı mı?" e-postası olmaz.

**F. Değişiklik yapılandırılmış.** Yolcu bilet sayfasında **"Değişiklik iste"** der; yapay zekâ yeni rotayı (ör. 3 bacaklı yolculuk)
çıkarır, fiyat farkını ve ceza kuralını gösterir; politika içindeyse doğrudan acentaya, değilse onaycıya gider.

### 3.2 Acenta tarafı (iş 5. el değil, 1. dakikada gelir)

**G. Seçenekleri sistem hazırlar.** Talep geldiği anda sistem politikaya uygun 1–3 uçuş seçeneğini çıkarır.
- **Faz 3 (GDS/NDC, S-16):** havayolu/GDS bağlantısıyla canlı fiyat ve PNR. [Doğrulanmalı: GDS lisansı, havayollarının NDC
  erişimi, IATA durumu]
- **O zamana kadar:** IATA'sız acenta için bilet ortağına giden **hazır talep kartı**: yapılandırılmış bacaklar, yolcu profilleri,
  politika ve saat sınırı. Ortağın cevabı (fiyat + PNR) mevcut teklif okuma (intake) ile kayda düşer.

**H. Acentada tek dokunuş.** Karar kutusunda tek kart: *"2 yolcu, 2 bacak, politika içinde, toplam X TL — Kes ve yolcuya gönder"*.
Para çıkışı olduğu için Face ID (ana çatı 5). Kart son tarihlidir (bilet saat sınırı, S-13); onaylayan meşgulse vekile gider (mevcut).

**I. Teslim doğrudan.** E-bilet PDF'i ve takvim dosyası (.ics) doğrudan yolcunun bağlantısına düşer; seyahat sorumlusu ve onaycı
yalnız özet görür. Bilet faturası proje/müşteri cari hesabına işlenir (mevcut finans).

**J. Değişiklik ve iptal.** Değişiklik talebi aynı kart düzeniyle gelir; fiyat farkı ve ceza gösterilir; tek dokunuş + Face ID.

### 3.3 Aynı vaka yeni akışta

| Adım | Bugün | Hedef |
|---|---|---|
| Talep | Yolcu → izinli asistan → koordinatör → ürün müdürü (3 e-posta) | Yolcu bağlantıya 1 kez yazar |
| Eksik bilgi | Soru e-postası, 6 gün cevapsız | Formda anında; yolcu 1 dk'da tamamlar |
| Müşteri onayı | Zincirde örtük | Politika içinde gerekmez; dışındaysa 1 dokunuş |
| Acentaya ulaşma | 9. gün, 5. el | Aynı dakika, yapılandırılmış kart |
| Seçenek + kesim | Elle arama + e-posta | Sistem hazırlar; acentada 1 dokunuş + Face ID |
| Değişiklik | Serbest metin, yeni zincir | "Değişiklik iste" → fark/ceza → 1 dokunuş |
| Teslim | Zincir geri sarılır | Doğrudan yolcunun bağlantısına |
| **Toplam** | ~10 e-posta, 6 kişi, 9 gün | **0 e-posta; yolcu ~1 dk, acenta ~30 sn** |

Gerçekçi hedef "sıfır" değil **"sıfıra yakın"**: yolcunun kendi talebini yazması ve acentanın parayı onaylaması kalır. Bunların
ikisi de bilinçli olarak insanda tutulur (aşağıda §5).

## 4. Bugün sistemde olanlar ve yeni yapılacaklar

| Gerekli parça | Durum | Not |
|---|---|---|
| Gelen e-posta / WhatsApp'tan talep çıkarma (intake, yapay zekâ) | ✅ var | Seyahat talebi için yeni alanlar: bacak, yolcu, saat penceresi |
| Karar kutusu, tek dokunuş, toplu onay, Face ID | ✅ var | Yeni kart tipi: "Bilet kes", "Bilet değişikliği" |
| Son tarihli kart, meşgul vekil, nöbet | ✅ var (S-13, S-01) | `ticketTimeLimit` alanı zaten tanımlı |
| Müşteri / tedarikçi link sayfaları (teklif, RFQ, rooming) | ✅ var | Aynı düzenle "Seyahat talebi" sayfası |
| Şifreli kişi verisi, rıza, maskeleme (K-1) | ✅ var | Yolcu profilleri misafir verisi düzeninde |
| Bilet ortağı kalemi (`iataStatus`) | ✅ var (S-16 ara çözüm) | Kart buna bağlanır |
| Müşteri seyahat politikası (kural tablosu) | 🆕 | `rules` düzeninde, müşteri kapsamlı (scoped rules var) |
| Seyahat talebi / bilet siparişi kaydı, değişiklik akışı | 🆕 | Silinmez kayıt + denetim (ana çatı 3) |
| Müşteri onaycısı (müşteri tarafı kullanıcı) | 🆕 | Bugün müşteri yalnız bağlantıyla geliyor; onaycı rolü gerekir |
| GDS / NDC canlı fiyat ve PNR | ⏳ Faz 3 | Lisans ve sertifikasyon [Doğrulanmalı] |

Tahmini iş: Faz A (GDS'siz, bilet ortağıyla) **≈ 3–4 geliştirici-haftası**; Faz B (GDS/NDC) S-16 tahmini (+15–20 hafta).

## 5. Ana çatıyla çelişen noktalar — ürün sahibine sorular

Sıfıra yakın emek için üç yerde mevcut değişmez kurallara dokunmak gerekiyor. CLAUDE.md gereği bunlar **sorulmadan uygulanmaz**.

**Ç-1. Yolcuya giden mesajlar (ana çatı 6: her dış mesaj insan onaylı).** Bugünkü kurala göre "talebiniz alındı", "eksik bilgi",
"bileti kestik" gibi her mesaj için ayrı onay kartı gerekir; bu da emeği geri getirir. Seçenekler:
- **A (önerilen, kuralı bozmaz):** Mesaj göndermek yerine yolcu durumu **kendi bağlantısında görür** (çekme, gönderme yok).
  Tek push, acentanın "Kes ve yolcuya gönder" onayına dahil edilir (bir onay = kesim + teslim).
- **B:** Yeni bir sistem bildirimi istisnası: yalnız onaylı bir sipariş içindeki **işlem bildirimleri** (alındı / kesildi / e-bilet),
  pazarlık ve serbest metin içermez. Mevcut iki istisnaya üçüncüsü eklenir.
- **C:** Kural aynen kalır; her mesaj tek dokunuşluk karttır.

**Ç-2. Politika içi biletin onaysız kesilmesi (ana çatı 5: para onayı Face ID, otomatik onay yok).** "Sıfır" için politika
içindeki bileti sistemin kendisinin kesmesi gerekir; bu, mevcut "para çıkışında her seferinde insan + Face ID" kuralıyla çelişir.
- **A (önerilen):** Kural kalır; acentada her bilet için tek dokunuş + Face ID (~30 sn). Toplu kart: "5 bilet hazır — hepsini kes".
- **B:** Müşterinin seyahat politikası içinde ve belirli tutarın altındaki biletler için yöneticinin verdiği **süreli, sınırlı
  kesim yetkisi** (yalnız GDS/NDC fazında; yapay zekâ değil kural motoru keser, her kesim denetim izinde).

**Ç-3. Müşteri tarafında kullanıcı (ana çatı 1–2 kapsamında ek).** Onaycı ve seyahat sorumlusu için müşteri şirketine ait
kullanıcılar gerekir. Bugün müşteriler sisteme yalnız tek kullanımlık bağlantılarla giriyor.
- **A (önerilen):** Hafif "müşteri onaycısı" rolü; yalnız kendi şirketinin seyahat taleplerini görür, aynı kiracı içinde RLS ile.
- **B:** Kullanıcı yok; onay da bağlantıyla (her talepte imzalı link + telefon doğrulaması).

## 6. Önerilen sıra

1. Ürün sahibi Ç-1, Ç-2, Ç-3'ü seçer.
2. **Faz A (GDS'siz):** seyahat talebi bağlantısı + e-posta/WhatsApp girişi, yolcu profilleri, müşteri politikası, durum sayfası,
   "Bilet kes ve gönder" kartı (bilet ortağıyla), değişiklik akışı, e-bilet teslimi. Bir pilot müşteride ölç: e-posta sayısı,
   talepten bilete süre, acenta dokunuş süresi.
3. **Faz B (S-16):** GDS/NDC bağlantısı; seçenekler ve PNR canlı; Ç-2 B seçildiyse politika içi otomatik kesim.

## 7. Ölçülecekler (pilot)

Talep başına e-posta sayısı (hedef 0), talepten bilete süre (hedef aynı gün, politika içinde < 1 saat), müşteride talebe dokunan
kişi sayısı (hedef 1: yolcu), acenta dokunuş süresi (hedef < 1 dk), "durum nedir?" sorusu sayısı (hedef 0), değişiklik
süresi (hedef < 1 saat).
