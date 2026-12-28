# 13 — Mağaza Uygulaması (iOS / Android, Capacitor) — karar M-1

> Karar: [12-v05-kararlar.md](12-v05-kararlar.md) **M-1** (23.11.2026): mevcut web uygulaması Capacitor ile iOS/Android'e sarılır,
> App Store / Google Play'e konur. Ana çatı 1: `apps/mobile` = **aynı** `apps/web` kodu; ayrı mobil kod tabanı yok.
> Önceki karar (PWA önce) ve gerekçesi: [08-mobil-karar.md](08-mobil-karar.md).

## 1. Ne yapıldı (özet)

| Konu | Uygulama | Dosya |
|---|---|---|
| Kabuk | Capacitor 8.6.3 (sabit sürümler), `appId` `com.miceos.app` **[Ürün kararı]**, ad "MICE OS", `webDir` = `apps/web/dist-native` | `apps/mobile/capacitor.config.ts`, `apps/mobile/ios`, `apps/mobile/android` |
| Tek kod tabanı | `vite build --mode native` (`VITE_PLATFORM=native`) aynı kaynaktan `dist-native/` üretir; sayfalar platforma göre dallanmaz, köprü `lib/platform.ts` | `apps/web/vite.config.ts`, `apps/web/src/lib/platform.ts` |
| Face ID / parmak izi onayı | Cihaza bağlı anahtar + işletim sistemi biyometrik istemi; **sunucu imzayı doğrular** (§2) | `lib/native/deviceKey.ts`, `apps/api/src/auth/device-key.ts`, migration `022_native_mobile.sql` |
| Bildirim | APNs (iOS, .p8 token) + FCM HTTP v1 (Android); kritik kart anında (iOS "time-sensitive", Android "critical" kanalı), rutin özet günde iki kez — Web Push ile aynı `NotificationService` | `lib/native/push.ts`, `apps/api/src/services/push-native.ts` |
| Çevrimdışı | Bağlantı `@capacitor/network` ile izlenir (kuyruk + saha paketi); saha paketi anahtarı Keychain / Keystore'da | `api/hooks.ts` `useOnline`, `OfflineQueueProvider.tsx`, `lib/fieldPack.ts` `NativePackStore` |
| Derin linkler | Universal Links / App Links: `/q/`, `/s/rfq/`, `/r/`, `/e/`, `/survey/`, `/projeler`, `/devir/` uygulama yüklüyse uygulamada açılır | `apps/web/public/.well-known/*`, `docker/nginx/default.conf.template`, `AndroidManifest.xml`, `App.entitlements` |
| "Projeye ilet" | Android paylaş menüsü (metin) → `/ilet` (PWA share target ile aynı sayfa); iOS paylaşım uzantısı planı §6 | `MainActivity.java`, `pages/ForwardToProject.tsx` |
| UX | Açılışta rolün ana ekranı (yönetici/ekip → Karar kutusu, saha → Saha, mali müşavir → Finans), güvenli alan boşlukları (yatay çentikte sekme çubuğu, soru çubuğu ve alt sayfalar dahil), tarayıcı davranışı yok (lastik bant kaydırma, uzun basma menüsü), onayda kısa titreşim (karar kutusu — teklif onayı, ceza kartı, pazarlık — ve prim onayı), dokunmatik ekranda her düğmede ≥ 44 px dokunma alanı, PDF/Excel işletim sistemi paylaş/önizle sayfasında | `components/NativeBridge.tsx`, `styles.css` (`html.native`), `platform.ts` `hapticSuccess` / `openFileNative` |
| Simge / açılış ekranı | PWA simgesinden üretilmiş **yer tutucular** (§9) | `apps/mobile/assets/*.png`, `npm run assets -w apps/mobile` |
| CI | `mobile-sync` (native web build + `cap sync`, yerel derleme yok) ve `android-debug-build` (`./gradlew assembleDebug`) | `.github/workflows/ci.yml` |

### v0.5 yeni ekranlar — mobil kontrol (05.12.2026)

| Akış | Biyometri | Titreşim | Not |
|---|---|---|---|
| Müşteri teklifi onayı (`quote_approval`) | her seferinde; uygulamada cihaz anahtarı (`biometricAssertion(decisionId)`), webde WebAuthn | ✓ | karar kutusu alt sayfası |
| İptal / kişi düşüşü ceza kartı (`condition_risk`, `cancellation_penalty`) | sunucunun `requiresBiometric` kararına göre, aynı yol | ✓ | tutarı yönetici yazar |
| Prim onayı (`/prim`) | her onayda; karara bağlı olmayan challenge (`decisionId` yok) | ✓ | mali müşavir salt okur |
| Acil devir-teslim | aynı `biometricAssertion()` | — | |

Doğrulama (Linux container): `vite build --mode native` + `npx cap sync` (iOS + Android) başarılı; `dist-native` tarayıcıda Capacitor
iOS köprüsü taklidiyle açıldığında yönetici `/`, saha `/saha`, mali müşavir `/finans` ekranına iniyor. Yerel derleme yapılmadı.

## 2. Biyometrik onay — neden cihaz anahtarı, neden WebView içinde WebAuthn değil

Ana çatı 5: para / sözleşme / teklif onayında Face ID step-up **sunucuda doğrulanır**. Uygulamada iki yol değerlendirildi:

| Seçenek | Sorun |
|---|---|
| WebView içinde WebAuthn (passkey) | Capacitor sayfayı `capacitor://localhost` (iOS) / `https://localhost` (Android) kökeninden sunar; WebAuthn bu kökeni RP kökenimizle (`WEBAUTHN_ORIGIN`) eşleştiremez. iOS'ta WKWebView + associated domains ile mümkün olsa bile sayfanın gerçek alan adından yüklenmesi gerekir (uygulama içi paket yerine uzak site → çevrimdışı kabuk ve mağaza "minimum işlev" riski). Android WebView'da WebAuthn desteği yeni ve cihaza göre değişken. |
| **Cihaza bağlı anahtar (seçilen)** | ECDSA P-256 anahtar çifti telefonda üretilir. Özel anahtar `@capgo/capacitor-native-biometric` `setData(accessControl: BIOMETRY_CURRENT_SET)` ile saklanır: iOS'ta `SecAccessControl .biometryCurrentSet` korumalı Keychain öğesi, Android'de her okumada `BiometricPrompt` + `CryptoObject` isteyen Keystore anahtarıyla şifreli. **Biyometrik kontrolü işletim sistemi uygular**; yeni parmak izi / yüz eklenirse anahtar geçersizleşir. Açık anahtar sunucuya kaydedilir (`device_keys`). |

Akış: `POST /api/auth/device-key/authenticate/options {decisionId}` → sunucu tek kullanımlık, 2 dk geçerli, **karara bağlı** challenge
üretir (`auth_challenges.decision_id`) → telefon biyometrik istemi gösterir → anahtar açılır → `mice-device-key-v1\nauthenticate\n<challenge>\n<keyId>\n<decisionId>`
imzalanır → `DecisionInput.biometric = { method: 'device_key', assertion }` → sunucu: anahtar bu kullanıcıya ait ve iptal edilmemiş mi,
challenge bu kullanıcı + bu karar için mi, kullanılmamış / süresi geçmemiş mi, imza doğru mu. Başka karara, başka kullanıcıya, tekrar
kullanıma ve iptal edilmiş anahtara `403`. Karar kaydına `biometric_method = 'device_key'`, `webauthn_credential_id = keyId`,
`decided_device = "iPhone (Uygulama)"` yazılır (denetim modeli değişmez).

Kayıt (`/register/options`) WebAuthn kaydı gibi **şifreyi yeniden sorar** (çalınmış oturum belirteci tek başına anahtar ekleyemez),
anahtar sahipliği imzayla kanıtlanır, yalnız `biometry_current_set` koruması kabul edilir; PIN ile geri düşüş (`useFallback`) onay için
kullanılmaz. Kayıp telefon: `POST /api/auth/device-key/revoke` (kullanıcı) + yöneticinin "her yerden çıkış"ı.

**Bilinen ödünleşim:** imza anında özel anahtar kısa süre WebView belleğindedir (WebCrypto ile imzalanır). Secure Enclave / StrongBox'ta
üretilip hiç çıkmayan anahtar daha güçlüdür; bunun için küçük bir yerel eklenti (Swift `SecKeyCreateSignature` + Kotlin
`KeyPairGenerator(AndroidKeyStore, setUserAuthenticationRequired)`) gerekir. Sunucu protokolü bilinçli olarak aynı tutuldu (P-256,
SHA-256, DER imzayı da kabul eder) → eklenti geldiğinde API ve veri modeli değişmez. **[Ürün kararı]** pilot sonrası yerel eklentiye
geçilsin mi (≈1–2 hafta, Mac + cihaz testi gerekir).

Web (PWA / masaüstü) aynen WebAuthn ile çalışır; çağıran ekranlar (karar kutusu, ana para birimi, acil devir) değişmedi.

## 3. Bildirim (APNs / FCM)

- Belirteç `POST /api/push/native/register {platform, token}` ile `push_subscriptions`'a eklenir (`platform`, `native_token`,
  `app_id` sütunları — migration 022; web abonelikleri `platform='web'`). Kapatma `…/unregister` = `active=false` (silme yok).
- Gönderim `createNotificationService()` içinde: önce Web Push (veya konsol yedeği), sonra kullanıcının yerel belirteçleri.
  APNs `410 Unregistered` / `BadDeviceToken`, FCM `404 UNREGISTERED` → abonelik `expired` olarak kapanır.
- Kritik: iOS `interruption-level: time-sensitive` (+ "Time Sensitive Notifications" yeteneği), `apns-priority 10`; Android
  `priority HIGH`, kanal `critical`. Rutin özet: iOS `passive` + `apns-collapse-id`, Android `NORMAL` + `collapse_key`.
- Bildirime dokunmak kritik kartı onaylar (`ack` linki → WhatsApp/SMS yedeği durur, §15) ve ilgili sayfayı açar.
- KVKK: yük Web Push ile aynı başlık/metin (misafir verisi yok); `NATIVE_PUSH_MINIMAL_PAYLOAD=1` kilit ekranında yalnız
  "Karar kutunuzda yeni bir iş var".

**Kimlik bilgisi kurulumu**

| Platform | Nereden | Ortam değişkeni |
|---|---|---|
| iOS | Apple Developer → Certificates, IDs & Profiles → Keys → "+" → *Apple Push Notifications service (APNs)* → `.p8` indir (bir kez indirilebilir); Team ID ve Key ID aynı sayfada | `APNS_TEAM_ID`, `APNS_KEY_ID`, `APNS_PRIVATE_KEY_PATH` (veya `APNS_PRIVATE_KEY`), `APNS_BUNDLE_ID`, `APNS_ENV` (`sandbox` Xcode derlemeleri, `production` TestFlight/App Store) |
| Android | Firebase konsolu → proje oluştur → Android uygulaması ekle (`com.miceos.app`) → `google-services.json` → `apps/mobile/android/app/` (repoya girmez, `.gitignore`); Proje ayarları → Hizmet hesapları → *Yeni özel anahtar* (JSON) | `FCM_SERVICE_ACCOUNT_PATH` (veya `FCM_SERVICE_ACCOUNT_JSON`), isteğe bağlı `FCM_PROJECT_ID` |

Sırlar yalnız ortam / gizli dosya (Docker secret, bulut secret manager) ile verilir; `.p8`, `.jks`, `google-services.json`
`.gitignore`'dadır.

## 4. Derleme ve çalıştırma

```bash
npm install                                            # kök (workspaces: apps/mobile dahil)
# 1) web'i uygulama modunda derle (aynı kaynak) — API adresi gerçek alan adı
VITE_API_BASE_URL=https://app.example.com/api VITE_APP_LINK_HOSTS=app.example.com \
  npm run build:native -w @mice/web                    # → apps/web/dist-native
# 2) yerel projelere kopyala (eklenti yapılandırması dahil)
cd apps/mobile && npx cap sync
# 3a) iOS (macOS + Xcode 16+; bağımlılıklar Swift Package Manager ile, CocoaPods yok)
npx cap open ios                                       # Xcode: Signing & Capabilities → Team; ▶ cihaz / simülatör
# 3b) Android (Android Studio, JDK 21, SDK 36)
npx cap open android                                   # veya: (cd android && ./gradlew assembleDebug)
```

- **API tarafı:** `CORS_ORIGIN`'e `capacitor://localhost,https://localhost` eklenir (uygulama bu kökenlerden çağırır).
- **Canlı yenileme (yalnız geliştirme):** `(cd apps/web && npx vite --host)` ve
  `CAP_SERVER_URL=http://<bilgisayar-LAN-IP>:5173 npx cap run android` (veya `ios`). Uygulama Vite sunucusunu açar; `/api`
  Vite vekiliyle API'ye gider. Mağaza derlemesinde `CAP_SERVER_URL` **boş** olmalı.
- Yerel projeler depoda; üretilen dosyalar (`ios/App/App/public`, `android/app/src/main/assets/public`, `capacitor.config.json`,
  `build/`, `Pods/`) `.gitignore`'da. `cap sync` her derlemede yeniden üretir.
- Bu depoda (Linux container) Xcode ve Android SDK yoktur: iOS/Android derlemesi burada doğrulanmadı; CI `android-debug-build`
  işi APK'yı üretir. iOS derlemesi için macOS gerekir (CI'da macOS runner ya da Xcode Cloud).

## 5. İmzalama, sürüm, dağıtım

| | iOS | Android |
|---|---|---|
| Hesap | **Apple Developer Program — kuruluş** (Organization) hesabı: D-U-N-S numarası (Dun & Bradstreet, ücretsiz, birkaç gün–2 hafta), tüzel kişi adı, yıllık ücret [Doğrulanmalı: güncel ücret] | **Google Play Console** kuruluş hesabı (tek seferlik ücret [Doğrulanmalı]); kuruluş doğrulaması (D-U-N-S istenebilir) |
| Kimlik | App ID `com.miceos.app` **[Ürün kararı]** — ilk yüklemeden sonra değişmez; yetenekler: Push Notifications, Associated Domains, Time Sensitive Notifications | `applicationId` aynı; Play App Signing açık (yükleme anahtarı bizde, imza anahtarı Google'da) |
| İmza | Xcode otomatik imzalama (Team seçimi) ya da dağıtım sertifikası + profil (CI) | Yükleme anahtarı: `keytool -genkeypair -v -keystore upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000`; Gradle: `MICE_KEYSTORE_PATH/_PASSWORD`, `MICE_KEY_ALIAS`, `MICE_KEY_PASSWORD` |
| Sürüm | `MARKETING_VERSION` (0.5.0) + her yüklemede artan `CURRENT_PROJECT_VERSION` | `MICE_VERSION_NAME` (0.5.0) + artan `MICE_VERSION_CODE` |
| Test dağıtımı | Xcode → Product → Archive → App Store Connect'e yükle → **TestFlight** (iç test: 100 kişiye kadar, incelemesiz; dış test: kısa beta incelemesi) | `./gradlew bundleRelease` → `.aab` → Play Console → **Dahili test** (100 kişiye kadar, dakikalar içinde) |
| Tek acenta / özel dağıtım | Apple Business Manager **Custom App** (yalnız seçili kuruluşa görünür) — SaaS'a geçince herkese açık | Play Console → yönetilen Google Play (özel uygulama) |

**Sürümleme kuralı:** pazarlama sürümü PRD sürümünü izler (v0.5 → `0.5.x`); yalnız web değişikliği içeren düzeltmeler de yeni
mağaza sürümü gerektirir (web kodu uygulamanın içinde). Uzaktan web güncellemesi (OTA / "live update") **kullanılmıyor** —
Apple 3.3.2 / 4.7 ve inceleme şeffaflığı için **[Ürün kararı]**: ileride Capgo/Appflow gibi bir canlı güncelleme servisi istenirse ayrı karar.

Universal / App Links için `apps/web/public/.well-known/` dosyalarındaki yer tutucular doldurulur:
`apple-app-site-association` → `TEAMID1234` yerine Apple Team ID; `assetlinks.json` → Play Console → *Uygulama bütünlüğü* →
*Uygulama imzalama anahtarı sertifikası SHA-256*. `App.entitlements` ve `MICE_APP_LINK_HOST` (Android) gerçek alan adına çevrilir.
nginx bu iki dosyayı `application/json` olarak, yönlendirmesiz sunar.

## 6. "Projeye ilet" (paylaş menüsü)

- **Android (uygulandı):** `AndroidManifest.xml` `ACTION_SEND text/plain` filtresi ("Projeye ilet" etiketi); `MainActivity` paylaşılan
  metni `miceos://ilet?text=…&title=…` iç linkine çevirir, `bootstrap.ts` `/ilet` sayfasını açar (PWA share target ile aynı sayfa,
  aynı "kişisel kanal, çalışan iletti" etiketi). Kişisel hesaplar okunmaz; yalnız kullanıcının paylaştığı metin (en çok 20.000 karakter).
- **iOS (planlandı, burada derlenemedi):** Xcode → File → New → Target → *Share Extension* ("Projeye ilet"), App Group
  (`group.com.miceos.app`). Uzantı `NSExtensionItem` içindeki metni/URL'yi alır, `miceos://ilet?text=…` linkini
  `openURL` ile ana uygulamaya verir (ya da App Group'a yazıp ana uygulama açılınca okur). `Info.plist`'te `miceos` şeması
  hazır (`CFBundleURLTypes`). Tahmini iş: 1–2 gün + cihaz testi.

## 7. Mağaza incelemesi riskleri

**Apple 4.2 (minimum işlevsellik / "web sitesi sarmalayıcısı") — neden geçer:**
uygulama bir web sitesini açmaz; arayüz uygulama paketinin içindedir ve çevrimdışı açılır. Yerel yetenekler ürünün çekirdeğidir:
(1) Face ID / Touch ID ile para, sözleşme ve teklif onayı (işletim sistemi Keychain erişim denetimi), (2) APNs ile kritik karar
bildirimi (time-sensitive) ve bildirimden doğrudan karta gitme, (3) çevrimdışı şifreli saha paketi ve bağlantı gelince gönderilen
kuyruk, (4) sistem paylaş menüsünden "Projeye ilet" (Android; iOS uzantısı planlı), (5) PDF/Excel'in sistem önizleme/paylaş sayfası,
(6) titreşimli onay geri bildirimi. İnceleme notuna bu liste ve **demo hesabı** (yönetici + saha) yazılır.

Diğer riskler:

| Kural | Risk | Önlem |
|---|---|---|
| 5.1.1 hesap | Kayıt olmadan kullanılamayan B2B uygulama | Demo hesap + inceleme notu; uygulama içinde hesap oluşturma yok → **hesap silme** zorunluluğu (5.1.1(v)) uygulanmaz, ama "hesabımı sil" talebi destek e-postasıyla [Doğrulanmalı] |
| 3.1.1 ödeme | Abonelik uygulama dışında satılır | Uygulamada fiyat / satın alma bağlantısı yok (B2B "reader"-dışı kurumsal hizmet) |
| 2.1 eksiksizlik | Yer tutucu simge, kırık link | §9 son görseller; `.well-known` dosyaları doldurulmuş olmalı |
| Android hedef API | Play her yıl hedef API yükseltir | `targetSdkVersion 36` (Capacitor 8 varsayılanı) |

## 8. Gizlilik — App Store "Nutrition Label" ve Google Play "Data safety" taslağı

Veri modelimize göre (KVKK, docs/09): uygulama **izleme (tracking) yapmaz**, reklam / analitik SDK'sı yok, veri üçüncü taraflarla
paylaşılmaz (Apple/Google yalnız bildirim taşıyıcısı). Misafir verisi modele gönderilmez (ana çatı 9).

| Veri türü (Apple / Google) | Toplanıyor mu | Amaç | Kimliğe bağlı | Not |
|---|---|---|---|---|
| Ad, e-posta (çalışan) | Evet | Uygulama işlevi, hesap | Evet | Acenta hesabı; giriş için |
| Telefon (misafir / tedarikçi irtibatı) | Evet | Uygulama işlevi | Evet | Rıza bazlı, şifreli (pgcrypto); saha paketi cihazda AES-GCM |
| Diğer kullanıcı içeriği (mesaj, belge, not) | Evet | Uygulama işlevi | Evet | "Projeye ilet" ile paylaşılan metin dahil |
| Cihaz kimliği (push belirteci) | Evet | Uygulama işlevi (bildirim) | Evet | APNs/FCM belirteci; kapatınca pasif |
| Biyometri | **Hayır** | — | — | Yüz / parmak izi cihazdan çıkmaz; sunucu yalnız açık anahtar ve imza görür |
| Konum, kişiler, fotoğraf, sağlık, finansal bilgi (kart) | Hayır | — | — | Ödeme onayı tutar bilgisi işletme verisidir, kullanıcı finans verisi değildir [Doğrulanmalı: hukuk] |
| Tanılama / çökme verisi | Hayır | — | — | Çökme SDK'sı eklenirse güncellenir |

Google Play ek sorular: veriler aktarımda şifreli (HTTPS) — **evet**; kullanıcı veri silme talebi — **evet** (acenta yöneticisi /
KVKK süreci, docs/09); veri toplama zorunlu — **evet** (işlev). Gizlilik politikası URL'si gerekir **[Ürün kararı / Doğrulanmalı:
hukuk]**. Android yedekleme kapalı (`allowBackup=false`, `data_extraction_rules.xml`).

## 9. Görseller

`apps/mobile/assets/` içindeki beş dosya PWA simgesinden çizilmiş **yer tutuculardır**: `icon-only.png` (1024², köşesiz, saydamlıksız),
`icon-foreground.png` + `icon-background.png` (Android uyarlanabilir simge, içerik %66 güvenli alanda), `splash.png` / `splash-dark.png`
(2732², ortada logo). Son tasarım geldiğinde bu dosyalar değiştirilip `npm run assets -w apps/mobile` çalıştırılır (resmi
`@capacitor/assets` üreticisi; ilk çalıştırmada ağdan iner). Mağaza için ayrıca: iPhone 6.9" ve 6.5" ekran görüntüleri, iPad
(destekleniyorsa), Play için 512² simge + 1024×500 öne çıkan görsel + telefon ekran görüntüleri.

## 10. Açık ürün kararları (M-1)

1. **[Ürün kararı]** Paket kimliği `com.miceos.app` ve görünen ad "MICE OS" kesinleşsin (değiştirilemez).
2. **[Ürün kararı]** Uygulama linkleri için üretim alan adı (`app.example.com` yer tutucu).
3. **[Ürün kararı]** Dağıtım: tek acenta pilotunda TestFlight + Play dahili test → Custom App / özel uygulama mı, doğrudan herkese açık mağaza mı.
4. **[Ürün kararı]** Cihaz anahtarının Secure Enclave / StrongBox yerel eklentisine taşınması (§2).
5. **[Doğrulanmalı]** Apple / Google hesap ücretleri, D-U-N-S süresi, gizlilik politikası metni, ihracat şifreleme beyanı (`ITSAppUsesNonExemptEncryption=false`).
