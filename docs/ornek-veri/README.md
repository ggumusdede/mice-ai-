# Örnek içe aktarım dosyaları (alıştırma için)

Bu klasördeki üç dosya **tamamen uydurmadır**: firma, kişi, VKN ve telefon numaraları gerçek değildir; e-postalar `example.com` altındadır.
Amaç, pilot kullanıcısının **Yönetim → Veri aktarımı** ekranında "önizleme"yi gerçek veriye dokunmadan denemesidir.

| Dosya | Dosya türü (ekranda) | Satır |
|---|---|---|
| `tedarikciler.csv` | Tedarikçiler | 15 |
| `musteriler.csv` | Müşteriler | 15 |
| `kisiler.csv` | Kişiler | 15 |

Başlıklar, sistemdeki şablonlarla birebir aynıdır (şablonu ekrandan da indirebilirsiniz). Ayırıcı `;`, kodlama UTF-8 (Excel'de çift tıklayıp açabilirsiniz).

## Her dosyada bilerek bırakılanlar

Son üç satır önizlemede şunları görmeniz içindir:

1. **Birebir tekrar:** aynı kayıt iki kez geçer (kesin eşleşme olarak önerilir).
2. **Benzer kayıt:** yazımı farklı ama aynı kişi / firma (olası eşleşme: "birleştir" veya "ayrı tut" siz karar verirsiniz).
3. **Hatalı satır:** zorunlu bir alan boştur (tedarikçide şehir ve hizmet türü, müşteride ad, kişide ad soyad). Önizleme bunu hata olarak gösterir, aktarmaz.

## Nasıl denenir

1. Yönetici olarak **Yönetim → Veri aktarımı** → "Yeni aktarım" (ör. "Deneme").
2. "Dosya türü"nü seçip dosyayı yükleyin. Sıra: önce tedarikçiler ve müşteriler, sonra kişiler (kişiler bu firmalara bağlanır).
3. Önizlemede sayıları (yeni, tekrar, hatalı) ve mükerrer önerilerini inceleyin; hatalı satırları düzeltin.
4. Yalnızca alıştırma ise **onaylamayın**. Aktarırsanız kayıtlar gerçek verinin yanına eklenir (silinmez, ancak birleştirilebilir). Gerçek veriye geçmeden önce bu denemeyi **demo / deneme ortamında** yapmanız önerilir.
