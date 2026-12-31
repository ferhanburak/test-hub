# test-hub

Birden fazla web ve mobil projeyi tek merkezden test eden, belgeleyen ve takip eden sistem.

- **Otomatik testler:** Vitest, Playwright, Jest, Maestro; ortak GitHub Actions workflow'ları
- **Test kataloğu:** Her testin ID'si ve belgesi (her projenin `tests/catalog/` klasörü)
- **Sorun takibi:** Kırılan testler için otomatik GitHub Issue
- **Otomatik belgeleme:** Koddan belge, diyagram ve devir paketi
- **Panel:** Web (PWA) ve masaüstü (Electron)

Durum: kurulum aşamasında.

## Çeltikci testlerini lokalde çalıştırma

Çeltikci reposu `../celtikci-law-firm` altında ve build alınmış olmalı. Başka bir yerdeyse `HUB_TARGET_DIR` ile göster.

```powershell
npm ci
npx playwright install chromium
$env:HUB_PROJECT = 'celtikci'; $env:HUB_SUITE = 'all'; npm run test:e2e
npm run report -- --project celtikci --catalog ../celtikci-law-firm/tests/catalog
```

`HUB_SUITE`: `local` (form istekleri yakalanır), `live` (salt okunur canlı kontrol), `all`.

Yeni bir web projesini bağlamak için `templates/web-project-ci.yml` dosyasını o projenin `.github/workflows/` klasörüne kopyala.

## SoundApp telefon testlerini lokalde çalıştırma

SoundApp reposu `../sound-app-v1` altında olmalı; Java gerekir. Üç kişilik testler Firebase emülatörü ve sabit örnek verilerle çalışır, gerçek projeye bağlanmaz. Canlı testler girişsizdir, kayıt yapan istekler tarayıcıda durdurulur.

```powershell
npm ci
npx playwright install chromium webkit
npm --prefix ../sound-app-v1 run e2e:build
$env:HUB_PROJECT = 'soundapp'; $env:HUB_SUITE = 'all'; npm run test:e2e
```

Uygulama kodu değişince `e2e:build` yeniden çalıştırılır. Testler telefon boyutunu ve dokunmayı benzetir; gerçek bildirim, ana ekrana kurulum ve diğer uygulamalar elle denenir.

`tests/<proje>/project.mjs` içindeki isteğe bağlı ayarlar:

| Ayar | Ne yapar |
| --- | --- |
| `devices` | `local` ve `live` için Playwright cihazları (varsayılan `Desktop Chrome`). Workflow gereken tarayıcıları kendisi kurar. |
| `previewCommand`, `previewTimeout` | Uygulamayı başlatan komut ve bekleme süresi. |
| `workers` | Aynı anda çalışan test sayısı (ortak veri kullanan projede `1`). |

Projenin `package.json` dosyasında `e2e:build` varsa workflow `build` yerine onu çalıştırır.

## Mobil projeler

Mobil (Expo) projeler `templates/mobile-project-ci.yml` ile `mobile-ci.yml` workflow'unu çağırır. Uygulamanın Jest testleri projenin kendi reposunda çalışır ve sonucu `test-results/test-hub-unit.json` dosyasına yazar; test-hub bunu projenin `tests/catalog/` kartlarıyla eşler. Kart ID'si testin adında ya da onu saran `describe` bloğunda geçebilir. Maestro uçtan uca akışları şimdilik lokalde çalışır. Bu akışların kartları `env: e2e-device` ile işaretlenir. Raporda "On device (local)" başlığı altında ayrı listelenir ve eksik test gibi görünmez. Durum ve tarih, karta yazılan son yerel koşudan gelir.

Cihazda koşudan sonra sonucu kartlara yazmak için test-hub klasöründen:

```powershell
node scripts/device-results.mjs --catalog <proje>/tests/catalog --junit <proje>/mobile/test-results/test-hub-maestro.xml
```

Betik yalnızca `env: e2e-device` kartlarının `status` ve `last_run` alanlarını günceller. Tarih, XML içindeki koşu zamanından (`timestamp`) alınır, yoksa dosyanın yazıldığı gündür; `--date YYYY-MM-DD` ile değiştirilebilir. Değişen kartlar projede commit edilir, sonraki CI raporu "Last run" sütununda bu tarihi gösterir. Kalan akış varsa betik 1 ile çıkar.

Uygulama dışındaki testler (ör. backend fonksiyonları, güvenlik kuralları) için `extra-test-script` verilir: workflow bu npm betiğini `extra-working-directory` klasöründe `npm ci` sonrası çalıştırır. Betik sonuçlarını `test-results/test-hub-*.json` (Jest/Vitest) ya da `test-hub-*.xml` (JUnit) olarak yazar. `node --test` için `--test-reporter=junit --test-reporter-destination=test-results/test-hub-<ad>.xml` yeterlidir; iç içe `describe` başlıkları JUnit'te `testsuite` adı olarak gelir, kart ID'si onlarda da geçebilir. Firebase Emulator Suite kullanan projeler `firebase-emulators: true` verir (Java 21 kurulur, emülatör indirmeleri önbelleğe alınır).

Supabase kullanan projeler `supabase: true` verir: workflow, Supabase CLI ile projenin `supabase/migrations` dosyalarını uygulanmış bir Postgres başlatır ve testlere `SUPABASE_DB_URL` ortam değişkenini verir. RLS testleri bu bağlantıyla `authenticated` ve `anon` rollerine geçip başka kullanıcının satırlarına erişmeyi dener. Docker gerektirdiği için bu testler lokalde `SUPABASE_DB_URL` yoksa atlanır.

## PR özeti

Proje reposunda açılan her pull request'e test-hub tek bir yorum yazar ve her koşuda o yorumu günceller: geçen, kalan ve kararsız test sayıları, kalan ve kararsız testlerin listesi (önceliğe göre), rapor ve ekran görüntüleri için koşu bağlantısı. Hata metni yoruma yazılmaz. Fork'lardan ve Dependabot'tan gelen PR'larda yorum yazılmaz, çünkü onların token'ı yazamaz. Yorum yazılamazsa PR kırmızıya dönmez. Bunun için projenin `test-hub.yml` dosyasında `test` işinin izinlerinde `pull-requests: write` bulunmalıdır (şablonlarda var). GitHub, PR'a yorumu `issues: write` ile yazdırmaz. İzin yoksa yorum atlanır ve koşuda bir uyarı görünür.

## Erişilebilirlik (axe)

Çeltikci (`CLT-WEB-028`, Türkçe ve İngilizce) ve SoundApp (`SND-WEB-041`) yerel testleri her sayfayı `@axe-core/playwright` ile WCAG 2.1 A/AA kurallarına göre tarar. Ortak yardımcı `tests/a11y.mjs`, sınıflandırma `scripts/lib/a11y.mjs` içindedir.

- Yeni bir ciddi (serious) ya da kritik (critical) bulgu testi kaldırır.
- Projede henüz düzeltilmemiş bulgular spec dosyasındaki `KNOWN` listesinde durur. Testi kaldırmazlar, raporda `a11y-known` notu olarak görünürler. Bulgu düzeltilince listeden çıkarılır.
- Daha hafif bulgular yalnızca `a11y-minor` notu olarak yazılır.
- Tarama, sayfada `aria-busy="true"` kalmayınca ve açılış animasyonları bitince yapılır; yarı saydam bir kart yanlış karşıtlık bulgusu vermez.
- SoundApp'te `tests/soundapp/local/a11y-themes.spec.mjs` yazı karşıtlığını her renk temasında ölçer. Temaları uygulamanın CSS'inden okur, yani yeni tema kendiliğinden kapsanır. axe, renk geçişli zemindeki yazıyı ölçemediği için test geçişleri düz renge çevirir; fotoğraf ya da başka bir geçiş üzerindeki yazılar yine ölçülmez.
- 21 Aralık 2026 itibarıyla bütün `KNOWN` listeleri boş.

## Emülatörde Maestro (`mobile-device`)

`mobile-device.yml`, bir Expo projesinin `.maestro/` akışlarını GitHub'ın Linux makinesinde bir Android emülatöründe çalıştırır. Projede `templates/mobile-device-project.yml` şablonuyla `test-hub-device.yml` adıyla bağlanır; her pazartesi ve elle başlatılabilir.

- Uygulama release olarak derlenir; JavaScript APK'nın içindedir, Metro gerekmez. Derleme yaklaşık 11 dakika, akışlar birkaç dakika sürer.
- Uygulama ayarı olarak yalnızca `EXPO_PUBLIC_*` satırları kabul edilir. Bunlar gerçek değer değil, uygulamanın açılması için yer tutuculardır; bu işteki akışlar hesap açmaz ve arka uca yazmaz.
- Akış adı kart kimliğiyle başlar (`name: MLK-MOB-018 ...`). Kartın ortamı `env: e2e-emulator` olur; her commit'te çalışmadığı için raporda ayrı listelenir.
- Sonuçlar ana dalda issue'lara işlenir. Akış kalırsa artifact'ta son ekran görüntüsü ve uygulama kaydı bulunur.
- İlk proje: Mülakat koçu (misafir modu).

## Bildirim

Kritik ya da yüksek öncelikli bir test kaldığında açılan Issue repo sahibine atanır. Orta ve düşük öncelikler ve kararsız testler atanmadan açılır. Repo sahibi atanamıyorsa (örneğin bir organizasyon) Issue atamasız açılır.

Test işi kalır ama kalan kartlı bir test yoksa, örneğin kurulum, derleme ya da workflow hatasında, `run-crash` etiketli tek bir "Test koşusu çöktü" Issue'su açılır ve repo sahibine atanır. Çökme sürerse aynı Issue'ya her koşu için bir not düşülür; sonraki başarılı koşuda Issue kendiliğinden kapanır. Issue'da log yoktur, yalnızca koşu bağlantısı bulunur.

Atanan Issue'lar için GitHub iki yoldan haber verir:

- **Telefon:** GitHub Mobile'da bildirimler açık olmalı.
- **E-posta:** GitHub → Settings → Notifications → "Participating, @mentions and custom" altında "Email" seçili olmalı.

Bildirimlerin geldiğini denemek için Actions sekmesinde **notify-test → Run workflow** çalıştır. Bot, repo sahibine atanmış bir "Bildirim denemesi" Issue'su açar; bildirim gelince Issue kapatılır. Issue'yu elle açmak işe yaramaz, çünkü GitHub kişiye kendi yaptığı işlem için bildirim göndermez.

## Canlı site izleme (`live-watch`)

`live-watch` workflow'u saatte bir canlı siteleri kontrol eder. Site listesi `live-sites.json` dosyasındadır:

- Tarayıcı testi olan siteler (`browserTests: true`) kendi salt okunur `live` testlerini çalıştırır.
- Diğerleri için sayfanın 200 döndüğü ve `expect` metnini içerdiği kontrol edilir. Kontrol iki kez daha denenir, tek bir yavaş yanıt alarm vermez.

Yanıt vermeyen her site için `live-down` etiketli tek bir Issue açılır ve repo sahibine atanır; telefon ve e-posta bildirimi gelir. Site düzelince Issue kendiliğinden kapanır. test-hub public olduğu için Issue'da yalnızca site adı, adres, kısa neden ve koşu bağlantısı bulunur; Actions dakikası harcanmaz.

Elle denemek için Actions sekmesinde **live-watch → Run workflow**. GitHub, 60 gün commit almayan public repolarda zamanlanmış workflow'ları durdurur ve bunu e-postayla bildirir; o durumda workflow Actions sekmesinden yeniden açılır.

## Proje analizi ve test üretimi (`/analyze`)

test-hub klasöründe açılan bir Claude Code oturumunda:

```
/analyze ../carfollow
```

Komut sırayla şunları yapar:

1. **Statik analiz.** `scripts/analyze.mjs` projenin `docs/analysis/` klasörüne `facts.json` ve `static.md` yazar. İçerik dosyalardan okunan kesin bilgilerdir: paketler, yapılandırma, Firestore koleksiyonları, Supabase tabloları ve RLS, route'lar, ortam değişkenlerinin adları, testler. Yalnızca git'te izlenen dosyalar okunur; `.env` dosyaları hiç açılmaz.
2. **Fonksiyon envanteri.** `functions.md` dosyasında her fonksiyonun ne yaptığı ve beklenen durumları (normal, sınır, hatalı girdi, yetki) listelenir, hangi kartın onu test ettiği de yazılır.
3. **Testler ve kartlar.** Testi olmayan riskli fonksiyonlar için gerçek testler yazılır, her biri kendi kart ID'siyle. Kartta `function`, `requirement` ile `## Amaç`, `## Beklenen` ve `## Adımlar` bölümleri bulunur. Bir koşuda en fazla 25 yeni kart yazılır.
4. **Çalıştırma ve rapor.** Testler çalıştırılır. `scripts/report.mjs --doc` tek parça `TEST-REPORT.md` üretir: özet, "Çözülmesi gerekenler" listesi ve her kart için amaç, beklenen durum, sonuç ve hata.
5. **Hatalar.** Testi yanlış olan düzeltilir. Kodda gerçek hata bulan test olduğu gibi kalır, kartına `needs_fix: true` ve bir `## Sorun` bölümü eklenir. Uygulama koduna dokunulmaz. Merge sonrası test-hub, kalan her test için `needs-fix` etiketli bir Issue açar.
6. **Belgeler.** `SRS.md` (ISO/IEC/IEEE 29148: fonksiyonel ve fonksiyonel olmayan gereksinimler, izlenebilirlik matrisi), `SDD.md` (IEEE 1016: mimari, bileşenler, veri, arayüzler, akışlar, güvenlik; Mermaid diyagramlarıyla) ve devir paketi `README.md` yazılır.

Yerelde hiçbir şey commit edilmez. Proje belgeleri test-hub'a değil, projenin kendi reposuna yazılır; test-hub public bir repodur.

CI'daki her test koşusu da aynı tek parça raporu (`TEST-REPORT.md`) üretir ve koşunun artifact'larına koyar.

Yalnızca statik kısmı çalıştırmak için:

```powershell
node scripts/analyze.mjs --target ../carfollow
```

Yerel sonuçlardan tek parça rapor üretmek için:

```powershell
node scripts/report.mjs --project mulakat-kocu --catalog ../mulakat-kocu/tests/catalog --unit ../mulakat-kocu/test-results/test-hub-unit.json --doc ../mulakat-kocu/docs/analysis/TEST-REPORT.md
```

## Analizi GitHub Actions'ta çalıştırma

`/analyze` komutunun yaptığı işi Claude, GitHub Actions'ta da yapabilir. Sonuç bir pull request olarak gelir: testler, kartlar, `TEST-REPORT.md`, `SRS.md`, `SDD.md` ve `functions.md`. Uygulama kodu commit edilmez; PR'a yalnızca test, kart ve belge dosyaları girer.

Bir projede açmak için:

1. `templates/analyze-project.yml` dosyasını projenin `.github/workflows/test-hub-analyze.yml` yoluna kopyala. İçindeki `project`, `id-prefix` ve `working-directory` değerlerini düzenle.
2. `claude setup-token` çalıştır, çıkan değeri projede `CLAUDE_CODE_OAUTH_TOKEN` secret'ı olarak ekle:

```powershell
gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo <sahip>/<repo>
```

3. Projede şu ayarı aç: Settings → Actions → General → Workflow permissions → **Allow GitHub Actions to create and approve pull requests**.
4. Actions sekmesinde **test-hub-analyze → Run workflow** ile başlat. İstersen başlamak için bir alan (`focus`) ve en fazla kart sayısı (`max-cards`) verebilirsin.

Ücret ve erişim:

- Kullanım Claude aboneliğinin limitinden düşer, ayrı bir API faturası çıkmaz. Ancak claude.ai'de "ekstra kullanım" açıksa limit aşımı ücretlendirilebilir.
- Private repolarda GitHub Actions dakikası harcanır.
- Workflow yalnızca elle ya da zamanlayıcıyla başlar. Fork PR'ları secret'a erişemez.
- Token yalnızca GitHub secret olarak tutulur.

Claude'un açtığı PR, `GITHUB_TOKEN` ile açıldığı için projenin normal test-hub workflow'unu tetiklemez. Testler PR'ı açmadan önce çalıştırılmıştır, sonuçlar `TEST-REPORT.md` içindedir. Merge sonrası ana dalda normal test-hub koşusu çalışır ve kalan testler için `needs-fix` etiketli Issue'lar açar.

## Zamanlanmış testler

Proje şablonlarında (`templates/*-project-ci.yml`) yorum satırı olarak bir `schedule` bloğu vardır. Açılırsa testler örneğin her pazartesi tam setle çalışır. Private repolarda bu Actions dakikası harcar.


## Panel (`ui/`)

Projelerin test durumunu gösteren bir React PWA: https://ferhanburak.github.io/test-hub/. Veriyi tarayıcıdan doğrudan GitHub'dan okur:

- **Kartlar:** Projenin `tests/catalog/` klasöründen okunur. test-hub'da `catalog/<proje>/` klasörü varsa o kullanılır; şu an hiçbir proje için yok.
- **Durum:** Açık `test-hub` Issue'su olan kart "kaldı" ya da "kararsız" görünür, diğerleri kartta yazan durumla görünür. `env` alanı `ci-` ile başlayan kartlar yalnızca CI'da koşar; kartta "skipped" yazsa bile son ana dal koşusu başarılıysa "geçti" sayılır.
- **Proje sağlığı:** Ana daldaki son *tamamlanmış* `test-hub.yml` koşusundan gelir. Süren ve iptal edilen koşular sonucu değiştirmez.
- **Canlı siteler:** `live-sites.json` listesi ile test-hub'daki açık `live-down` Issue'larından gelir. Kontrol bir gün koşmazsa panel uyarır.
- **Eğilim:** Son 20 ana dal koşusunun başarı oranı ve ortalama süresi, ayrıca en sık kararsız kalan testler (`flaky` etiketli Issue geçmişinden).

Ekranlar:

- **Projeler:** En üstte "İlgilenmen gerekenler": yanıt vermeyen site, çöken koşu, kalan ve kararsız testler. Altında proje kartları.
- **Proje sayfası:** Son koşular, test listesi (durum filtresi ve arama), cihaz ve emülatör testlerinin son koşusu. GitHub'ın kapattığı bir test-hub workflow'u varsa burada yazar.
- **Release hazırlığı:** Her proje için "Hazır", "Uyarılarla hazır" ya da "Hazır değil". Kalan kritik test, çöken koşu ya da başarısız son koşu release'i durdurur. Diğer kırıklar, kararsız testler, yazılmamış ya da atlanan kritik testler, 7 günden eski telefon koşuları ve 9 günden eski emülatör koşuları uyarıdır.
- **Analiz ve belgeler:** Proje sayfasında test raporu, fonksiyon envanteri, SRS, SDD ve devir paketi bağlantıları görünür. "Analiz ve test üret" düğmesi projenin `test-hub-analyze.yml` workflow'unu başlatır; sonuç pull request olarak gelir. Bunun için token'da Actions izninin Read and write olması gerekir.
- **Proje ekleme:** Ayarlar ekranında "Repolarımı listele" ile kendi repolarından birini panele eklersin. Eklenen projeler yalnızca o tarayıcıda saklanır, kartlar `tests/catalog/` klasöründen okunur.
- **Not düşme:** Kalan bir testin satırında "Not ekle" ile Issue'ya yorum yazılır. Token'da Issues izninin Read and write olması gerekir.
- **Ayarlar:** GitHub token'ı. Kaydetmeden önce denenir; sonra hangi projeleri okuyabildiği ve hangi izinlerin eksik olduğu listelenir.

Public projeler token olmadan görünür. Private projeler için salt okunur bir fine-grained token gerekir: Actions, Contents ve Issues izinleri Read-only olmalı (Metadata kendiliğinden eklenir). Token yalnızca tarayıcıda saklanır ve sadece api.github.com'a gönderilir. Yayınlanan sayfanın güvenlik kuralı (CSP) başka bir adrese istek atılmasına izin vermez. Sayfanın kendisinde proje verisi yoktur.

Yenileme ve hatalar:

- Panel açıkken kendini yeniler: token varsa 5 dakikada bir (süren koşu varsa dakikada bir), token yoksa 20 dakikada bir. GitHub token'sız kullanımda saatte 60 istek tanır, bir yenileme 15 istek harcar; sınır dolarsa panel ne zaman açılacağını yazar.
- Son alınan veri tarayıcıda saklanır. İnternet yoksa, istek sınırı dolduysa ya da GitHub yanıt vermiyorsa panel eski veriyi, ne zaman alındığını ve nedenini gösterir. Token silinince bu veri de silinir.
- Token geçersizse ya da bir izni eksikse panel bunu söyler ve eksik bilgiyle "Sağlam" demez.

Lokalde çalıştırmak için:

```powershell
npm --prefix ui ci
```

```powershell
npm --prefix ui run dev
```

Tarayıcı testleri sahte bir GitHub ile çalışır, token gerekmez. Masaüstünde açık, telefonda koyu temayla koşar:

```powershell
npx playwright test -c playwright.panel.config.mjs
```

Yayın: `ui-pages` workflow'u, ana dala gelen `ui/` değişikliklerinde önce testleri koşturur, geçerse paneli GitHub Pages'e yükler. Bunun için repoda bir kez Settings → Pages → Source: **GitHub Actions** seçilmelidir.
