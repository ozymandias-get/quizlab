# Quizlab Reader

<p align="center">
  PDF'leri yapay zeka asistanlarıyla yan yana okumak için yerel odaklı masaüstü çalışma alanı.
</p>

<p align="center">
  <a href="README.md">English</a>
  &nbsp;•&nbsp;
  <a href="https://github.com/ozymandias-get/quizlab/releases">Sürümler</a>
  &nbsp;•&nbsp;
  <a href=".github/CONTRIBUTING.md">Katkıda bulunma</a>
  &nbsp;•&nbsp;
  <a href=".github/SECURITY.md">Güvenlik</a>
  &nbsp;•&nbsp;
  <a href="docs/ARCHITECTURE.md">Mimari</a>
  &nbsp;•&nbsp;
  <a href="docs/ROADMAP.md">Yol haritası</a>
  <br>
  <img alt="Sürüm" src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fozymandias-get%2Fquizlab%2Fmaster%2Fpackage.json&query=%24.version&label=s%C3%BCr%C3%BCm&color=blue">
</p>

---

## Genel bakış

Quizlab Reader, bir PDF çalışma alanı ile bir dizi yapay zeka sohbet sitesini tek
pencerede birleştirir. Sol panel çok sekmeli PDF okuyucudur; sağ panel sekmeli
yapay zeka oturumlarını barındırır. Her site, ana sürecin sahip olduğu bir
`WebContentsView` içinde ve kalıcı bir Chromium bölümünde çalışır; girişler
yeniden başlatmalardan sonra korunur. Seçilen metin, sayfa metni, sayfa görseli ve
kırpılmış ekran görüntüleri **AI Taslağı** alanında toplanır ve CDP veya DOM
otomasyonu ile aktif yapay zeka sekmesine gönderilir.

Uygulama; makale, ders notu ve kitap okuyup bunlar hakkında yapay zekaya soru
soran kişiler için tasarlanmıştır. Paketlenmiş bir analiz SDK'sı yoktur ve
belgeleriniz yüklenmez: uygulamanın yazdığı her şey kendi kullanıcı verisi
klasöründe kalır. Ağ trafiği yalnızca sizin yönlendirdiğiniz yerlerde oluşur:
açtığınız yapay zeka siteleri, yapılandırdığınız sağlayıcılar, yerel çerez köprüsü
ve güncelleme bildirimi için GitHub Releases sorgusu.

![Solda PDF, sağda ChatGPT açık Quizlab Reader çalışma alanı](docs/screenshots/workspace.png)

## Özellikler

### PDF çalışma alanı

- **Çoklu sekme** — birden fazla belgeyi yan yana açın, sekmeleri sürükleyerek
  sıralayın ve sekme menüsünden kapatın. Okuma ilerlemesi dosya başına saklanır ve
  yeniden açıldığında geri yüklenir.
- **Yerel görüntüleyici** — sürekli akış veya sayfa sayfa modu, sayfa küçük
  resimleri, yazılarak sayfaya atlama, %10–%500 yakınlaştırma, `Ctrl`/`Cmd` + fare
  tekerleği ile yakınlaştırma ve pan aracı (geçici pan için `Space`).
- **Geçerli sayfada arama** — büyük/küçük harf duyarlılığı ve tam kelime
  seçenekleri; eşleşmeler görüntülenen sayfada vurgulanır.
- **Seçim eylemleri** — metin seçince **AI'ye Gönder** ve **Taslağa Ekle** içeren
  yüzen menü açılır; sayfaya sağ tıklayınca **Bu Sayfanın Metnini AI'ye Ekle**,
  **Sayfayı Görsel Olarak AI'ye Ekle** ve **Alan Seçerek Görseli AI'ye Ekle**
  seçenekleri görünür.
- **Okuma geçmişi** — boş panel son belgeleri Bugün, Bu hafta ve Daha eski
  gruplarında ilerleme yüzdesiyle listeler; arama, taşınmış dosya için yeniden
  bağlama ve tek tek/tümünü silme vardır.
- **Odak modu** — PDF veya yapay zeka panelini tam pencereye genişletin; `Esc` ile
  bölünmüş görünüme dönün.
- **Sürükle-bırak** — PDF'yi sol panele bırakarak dosya penceresi açmadan yükleyin.

![Sayfa küçük resimleri ve sayfa içi arama sonuçlarıyla PDF araç çubuğu](docs/screenshots/pdf-tools.png)

### AI Taslağı ve gönderme

- **AI Taslağı** — kuyruğa alınan metin ve görsel öğeleri eklenme sırasıyla tek
  bir mesajda birleştirilir. Kuyruk en fazla 20 öğe tutar; önizleme, tek öğe
  kaldırma ve geri alma, tümünü temizleme onayı vardır.
- **Hızlı komutlar** — Açıkla, Özetle, Sınav sorusu, Flashcard, Terimler,
  Mekanizma, Klinik ve Tekrar. Etiketler ve istem metinleri **Ayarlar →
  Promptlar** altından düzenlenir.
- **Kayıtlı prompt ve ek not** — aynı mesaja bir kütüphane promptu ve ek bir
  talimat eklenebilir.
- **Otomatik gönder varsayılan olarak kapalıdır** — kapalıyken düğme **AI
  kutusuna hazırla** yazar ve yalnızca metni/görseli sitedeki kutuya bırakır.
  Açıkken uygulama mesajı ayrıca gönderir. Anahtar genel bir tercihtir.
- **Güvenli tekrar** — gönderim başlamadı, kısmen uygulandı, uygulandı veya
  belirsiz olarak raporlanır. Taslak öğeleri yalnızca doğrulanmış uygulamadan
  sonra tüketilir; kısmen gönderilen öğe mükerrer gönderime kilitlenir.

![Bir metin parçası ve bir sayfa görseli kuyrukta olan AI Taslağı](docs/screenshots/ai-draft.png)

### Seçim ve sayfa eylemleri

| Metin seçimi                                                                                            | Sayfa sağ tık menüsü                                                                                             |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| ![AI'ye Gönder ve Taslağa Ekle eylemleriyle seçilmiş PDF metni](docs/screenshots/selection-actions.png) | ![Sayfa metni, sayfa görseli ve alan görseli eylemleriyle PDF sağ tık menüsü](docs/screenshots/page-actions.png) |

### Yapay zeka çalışma alanı

- **AI ana sayfası** — platformlar, son çalışmalar ve sabitlenen bağlantılar
  arasında arama; favoriler; sabitlenen projeler; son sohbetler ve tüm platform
  kataloğu.
- **Sekmeli oturumlar** — her yapay zeka sitesinin kalıcı bir sekmesi ve kendi
  oturumu vardır. Sekmeyi yenileyin, proje olarak sabitleyin veya sekme
  şeridinden ayarları açın.
- **Yaşam döngüsü** — 1–10 arası yapay zeka sekmesini sıcak tutun (varsayılan 3)
  ve hareketsiz sekmeleri 30 saniye–10 dakika sonra uyutun (varsayılan 10 dakika).
  Platform bazlı **Asla Uyut** listesi vardır. Uyandırma, URL'yi ve sohbeti korur.
- **Odak modu** — yapay zeka paneli tam pencereyi alabilir; yönetilen görünüm
  yeniden yüklenmez, yalnızca yeniden konumlanır.
- **Özel platformlar** — herhangi bir HTTPS sohbet sitesini kendi kalıcı bölümüyle
  ekleyin. Özel platformlar oturumu uygulama içinde tutar ve Chrome oturum
  aktarımı hedefi değildir.

![Favoriler, sabitlenmiş bir proje ve sekiz varsayılan platformla AI ana sayfası](docs/screenshots/ai-home.png)

### Chrome entegrasyonu ve seçici otomasyonu

- **Site başına oturum aktarımı** — bir platform için **Chrome'dan çek**
  anahtarını açın; paketli Chrome eklentisi o sitenin çerezlerini (ve izin
  listesindeki localStorage anahtarlarını) yerel köprüye bırakır. Anahtar
  kapalıyken site uygulama içinde giriş ister. Anahtarı kapatmak o sitenin
  aktarılmış oturumunu siler.
- **Chrome profilleri** — her Chrome profili ayrı eşleşir; biri aktarım kaynağı
  olarak seçilir ve diğer profillerden gelen paketler reddedilir.
- **Sihirli Seçici** — CSS yazmak yerine mesaj giriş alanını ve gönderme
  düğmesini Chrome eklentisinin yan panelinden seçin. Uygulama seçimi doğrular ve
  saklar; eklenti aynı aracı **Magic Selector** adıyla etiketler.
- **Otomatik keşif** — eklenti, giriş/gönderme adaylarını salt okunur biçimde
  tespit edebilir ve en fazla on dakika normal kullanımdan öğrenebilir. Sayfaya
  hiçbir şey yazılmaz ve test mesajı gönderilmez.
- **Kendini onaran seçiciler** — bulunan seçici aday olarak saklanır; güven ve
  titreme denetimlerini geçmeli ve ancak üç ardışık başarılı gerçek gönderimden
  sonra kalıcılaşmalıdır. Önceki birincil seçici yedek olarak kalır.
- **Paylaşılan Google oturumu** — Gemini, AI Studio ve NotebookLM tek
  `persist:gemini_web_profile` bölümünü ve tek ayar satırını kullanır. Satır
  kapatılırsa hepsi çıkış yapar.

### Görünüm ve sistem entegrasyonu

- **Tema** — açık, koyu veya sistem.
- **Panel yerleşimi** — PDF solda/AI sağda veya tersi.
- **Seçim rengi** — AI gönder düğmesini de renklendirir.
- **Diller** — İngilizce ve Türkçe; ilk çalıştırmada seçilir, **Ayarlar →
  Genel** altından değiştirilir. Dil başına on beş JSON dosyası tek i18next
  ad alanına düzleştirilir.
- **Depolama** — ölçülen önbellek kullanımı, otomatik temizlik ve 1 GB bütçenin
  %80'inde uyarı.
- **Güncelleme bildirimi** — açılıştan kısa süre sonra GitHub Releases API'sini
  sorgular ve sürüm sayfasına bağlantı verir. Hiçbir şey indirmez veya kurmaz.
- **Windows entegrasyonu** — `.pdf` dosyaları için isteğe bağlı, kullanıcı
  düzeyinde "QuizLab ile Aç" girdisi. Varsayılan PDF uygulaması değişmez.

### Odak modu

İki panelden biri durumunu kaybetmeden tam pencereyi alabilir. PDF sayfasını,
yakınlaştırmayı ve kaydırmayı korur; yapay zeka görünümü yeniden yüklenmeden
yeniden konumlanır.

![PDF'nin tam pencereye genişletildiği odak modu](docs/screenshots/focus-mode.png)

## Ayarlar

Ayarlar üç grupta beş sekme içerir.

| Genel (görünüm, yerleşim, dil)                                                                           | YZ Yaşam Döngüsü (sıcak sekmeler, uyku süresi)                                                                           |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| ![Tema, panel yerleşimi, seçim rengi ve dil içeren Genel sekmesi](docs/screenshots/settings-general.png) | ![Eşzamanlı sekme ve uyku süresi denetimlerini içeren YZ Yaşam Döngüsü sekmesi](docs/screenshots/settings-lifecycle.png) |

| Promptlar (hızlı komutlar ve prompt kütüphanesi)                                                             | AI Platformları (etkinleştir, favorile, varsayılan yap, özel ekle)                                                          |
| ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| ![Sekiz hızlı komut ve prompt kütüphanesini içeren Promptlar sekmesi](docs/screenshots/settings-prompts.png) | ![Platform ayrıntıları ve etkin platform listesini içeren AI Platformları sekmesi](docs/screenshots/settings-platforms.png) |

| Selektörler (platform başına)                                                                                            | Oturum ve Chrome entegrasyonu                                                            |
| ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| ![Kayıtlı ana makine, öğe sağlığı ve gönderme modunu içeren Selektörler paneli](docs/screenshots/settings-selectors.png) | ![Chrome'dan çek anahtarını içeren Oturum paneli](docs/screenshots/settings-session.png) |

| Hakkında (sürüm, güncellemeler, depolama, tanılama)                                                                      |
| ------------------------------------------------------------------------------------------------------------------------ |
| ![Sürüm, güncelleme denetimi, depolama ve sorun bildirmeyi içeren Hakkında sekmesi](docs/screenshots/settings-about.png) |

## Desteklenen yapay zeka platformları

Sekiz platform hazır olarak açıktır:

| Platform     | Adres                           | Not                       |
| ------------ | ------------------------------- | ------------------------- |
| ChatGPT      | `https://chatgpt.com`           |                           |
| Gemini       | `https://gemini.google.com/app` | Paylaşılan Google oturumu |
| AI Studio    | `https://aistudio.google.com`   | Paylaşılan Google oturumu |
| DeepSeek     | `https://chat.deepseek.com`     |                           |
| Qwen         | `https://chat.qwen.ai`          |                           |
| Claude       | `https://claude.ai`             |                           |
| Kimi         | `https://kimi.com`              |                           |
| M365 Copilot | `https://m365.cloud.microsoft`  |                           |

Katalogda kırk iki sohbet servisi kapalı olarak gelir ve **AI ana sayfası → Tüm
platformları göster** veya **Ayarlar → AI Platformları** altından açılabilir:
NotebookLM, Copilot, Grok, Perplexity, Mistral/Le Chat, Poe, You.com, Duck.ai,
HuggingChat, Manus, Meta AI, Pi, Character.AI, Replika, DeepAI, Andi, BLACKBOX AI,
GitHub Copilot, Venice, Lumo, Z.ai, MiniMax, Doubao, Tencent Yuanbao, ERNIE,
iFlytek Spark, StepFun, LongCat, Allen AI Playground, Monica, Merlin, Chatsonic,
Jasper Chat, TextCortex, HIX AI, Cohere Coral, MaxAI, Abacus ChatLLM, Genspark,
Felo, Scira ve T3 Chat.

Katalog kayıtları sağlayıcıya özel otomasyon iddia etmez; aynı seçici ve CDP
hattını kullanır ve Sihirli Seçici ile onarılabilir. Yalnızca sekiz varsayılan ve
katalog kayıtları oturum aktarımı hedefidir; özel platformlar değildir.

## Gereksinimler

**Uygulamayı çalıştırmak için**

- Windows 10/11 (x64) — yayınlanan yükleyici kullanıcı düzeyinde bir NSIS
  paketidir. Gezgin sağ tık girdisi yalnızca Windows'ta çalışır; yerel Chrome
  çerez köprüsü uygulamanın çalıştığı her yerde çalışır.
- macOS — `dmg` ve `zip` hedefleri yapılandırılmıştır ancak sürüm iş akışı macOS
  derlemesi yapmaz; `npm run build:mac` ile yerelde üretin.
- Linux — AppImage ve `deb` CI tarafından derlenir.
- Yapay zeka özellikleri için ağ bağlantısı gerekir. PDF okumak için başka
  hiçbir şey gerekmez.

**Kaynaktan derlemek için**

- Node.js `24.15+` veya `26+` — CI iki hattı da çalıştırır; alt sınır jsdom 31'in
  `engines` aralığından gelir.
- npm — kilit dosyası `package-lock.json`, CI `npm ci` kullanır.
- Git.
- Yalnızca oturum köprüsü eklentisini istiyorsanız Google Chrome.
- Yalnızca Google servislerini kullanacaksanız Google hesabı.

## Kurulum

Platformunuz için yükleyiciyi
[Sürümler](https://github.com/ozymandias-get/quizlab/releases) sayfasından indirin.

| Platform | Dosya                                                                               |
| -------- | ----------------------------------------------------------------------------------- |
| Windows  | `QuizLab-Setup-<version>-x64.exe` — NSIS, kullanıcı düzeyinde, yönetici gerektirmez |
| Linux    | `.AppImage` (doğrudan çalıştırın) veya `.deb` (`dpkg` ile kurun)                    |
| macOS    | CI derlemez — `npm run build:mac` ile yerelde üretin                                |

Windows yükleyicisi imzasızdır, bu yüzden ilk çalıştırmada SmartScreen uyarısı
gösterebilir. Kullanıcı düzeyinde kurulur, hiçbir zaman yetki istemez ve kaldırma
sırasında `%AppData%\Quizlab Reader` yerinde kalır. İsteğe bağlı Gezgin sağ tık
girdisi `SystemFileAssociations\.pdf` altına kullanıcı düzeyinde kaydedilir;
varsayılan PDF uygulaması değişmez. Ayrıntı için
[docs/windows-installer.md](docs/windows-installer.md) dosyasına bakın.

## Chrome eklentisi kurulumu

Eklenti uygulamayla birlikte gelir; ayrı bir mağaza kaydı yoktur.

1. **Ayarlar → AI Platformları → Chrome Entegrasyonu** bölümünü açın ve
   **Eklentiyi kur** düğmesine basın. Uygulama paketli eklentiyi kullanıcı verisi
   klasöründeki sabit bir yere kopyalar ve yolu panoya koyar.
2. `chrome://extensions` sayfasını açın, **Geliştirici modu**nu etkinleştirin ve
   **Paketlenmemiş öğe yükle** ile kopyalanan yolu seçin.
3. Quizlab'da **Eşleştir** düğmesine basın ve eşleştirme kodunu kopyalayın. Eklenti
   yan panelini açıp kodu yapıştırın ve eşleştirin.
4. İstediğiniz servise Chrome'da giriş yapın, sonra Quizlab'da o platformun
   **Chrome'dan çek** anahtarını açın. Bu anahtar platformu etkinleştirmekten
   ayrıdır.
5. Yeni bir servis için önce eklenti panelinden istenen site alan adlarına izin
   verin, ardından oturumu aktarın.

Geliştirme derlemeleri ayrı eklenti adı, kimliği, port aralığı (`52010-52020`),
eşleştirme anahtarı ve kullanıcı verisi klasörü kullanır. Geliştirme eklentisi
kurulu uygulamaya, kurulu eklenti geliştirme uygulamasına erişemez. Uygulama
güncellendikten sonra **Eklentiyi kur** düğmesine yeniden basın ve eklentiyi
`chrome://extensions` üzerinden yeniden yükleyin.

## Kullanım

1. Uygulamayı başlatın. İlk çalıştırmada İngilizce veya Türkçe seçin.
2. PDF'yi sol panele bırakın veya **PDF Dosyası Seç** düğmesini kullanın. Her
   belge kendi sekmesinde açılır.
3. AI ana sayfasından bir platform açın veya **Ayarlar → AI Platformları**
   altından kendi platformunuzu ekleyin. Bir kez giriş yapın; oturum hatırlanır.
4. PDF içinde metin seçip **AI'ye Gönder** (hemen gönder) veya **Taslağa Ekle**
   (kuyruğa al) seçin. Sayfaya sağ tıklayarak sayfa metni, sayfa görseli veya alan
   görseli ekleyin.
5. **AI Taslağı**nı açın, kuyruğu gözden geçirin, isterseniz bir hızlı komut veya
   kayıtlı prompt seçip not ekleyin ve **AI kutusuna hazırla** düğmesine basın.
   Uygulamanın mesajı da göndermesini istiyorsanız **Otomatik gönder** anahtarını
   açın.
6. Yapay zeka panelinin boyutunu değiştirmek için ayracı sürükleyin, 50/50 için
   çift tıklayın veya **PDF'e Odaklan** / **Yapay Zekaya Odaklan** kullanın.
7. Bir sitenin düzeni değişirse giriş alanını/düğmesini Chrome eklentisindeki
   Sihirli Seçici ile onarın. Çalışan bir seçici olana kadar uygulama yanlış
   öğeye yazmak yerine göndermeyi reddeder.

## Yapılandırma

Neredeyse her şey uygulama içinden yapılandırılır. Düzenlenecek bir yapılandırma
dosyası ve `.env` yükleyicisi yoktur: Electron ana süreci doğrudan `process.env`
okur, dolayısıyla değişkenleri onu başlatan kabukta tanımlayın. `.env.example`
listenin tamamını belgeler; geliştirmede önemli olanlar:

| Değişken                        | Etkisi                                                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `APP_RENDERER_URL`              | Ana pencerenin yüklediği geliştirme sunucu adresi (varsayılan `http://localhost:5173`)                    |
| `APP_OPEN_DEVTOOLS=1`           | Başlangıçta DevTools'u aç                                                                                 |
| `QUIZLAB_PROFILE`               | Kullanıcı verisi dizini son eki; `stable` dışındaki değer tek örnekli kilidi de kapatır                   |
| `QUIZLAB_USER_DATA_DIR`         | Kullanıcı verisi için mutlak yol geçersiz kılma                                                           |
| `QUIZLAB_DISABLE_GPU=1`         | Donanım hızlandırmayı kapat                                                                               |
| `QUIZLAB_EXTENSION_BRIDGE_PORT` | Chrome çerez köprüsü için yerel port; kurulu uygulama `51999-52009`, `npm run dev` `52010-52020` kullanır |

**Veriler nerede durur.** Uygulama her şeyden önce kullanıcı verisi dizinini
taşır:

| Profil   | Dizin                                                              |
| -------- | ------------------------------------------------------------------ |
| `stable` | `<appData>/Quizlab Reader` — Windows'ta `%AppData%\Quizlab Reader` |
| `dev`    | `<appData>/Quizlab Reader Dev` (paketlenmemiş çalıştırmalar)       |
| diğer    | `<appData>/Quizlab Reader <profil>`                                |
| geçersiz | `QUIZLAB_USER_DATA_DIR`                                            |

Bu dizinin içinde `app_settings.json`, `ai_custom_selectors.json`,
`ai_custom_platforms.json`, `pdf-allowlist.json`, `site-sessions.json`,
`bridge-secret.json`, `bridge-profiles.json`, `bridge-environment.json`,
`Partitions/<ad>/` Chromium verisi, `logs/` ve kurulmuş eklenti klasörü bulunur.
Veritabanı yoktur.

## Teknoloji altyapısı

| Alan                    | Seçim                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------- |
| Masaüstü çalışma zamanı | Electron 45                                                                            |
| Arayüz                  | React 19; yönlendirici yok (özel durum tabanlı çalışma alanı)                          |
| Dil                     | TypeScript 6                                                                           |
| Derleme                 | Vite 8 (renderer), `tsc` + esbuild (main/preload), electron-builder (paketleme)        |
| PDF motoru              | `pdfjs-dist@6.5.438` + uygulamaya ait yerel görüntüleyici, worker `pdf.worker.min.mjs` |
| Stil                    | HeroUI semantik token'ları ile Tailwind CSS 4 ve az sayıda CSS modülü                  |
| Durum                   | Bileşenler arası durum için Zustand 5, IPC okumaları için TanStack React Query 5       |
| Arayüz primitifleri     | HeroUI v3 (React Aria), Lucide ikonlar                                                 |
| Animasyon / efekt       | CSS geçişleri ve keyframe'ler, HeroUI yerleşikleri, Inter Variable (Fontsource)        |
| Otomasyon               | `webContents.debugger` üzerinden Chrome DevTools Protocol ve enjekte DOM betikleri     |
| i18n                    | i18next + react-i18next                                                                |
| Test                    | Vitest 5 + Testing Library                                                             |
| Lint / biçimlendirme    | ESLint 10, Prettier, Stylelint, dependency-cruiser                                     |
| Güvenlik araçları       | Electronegativity, Semgrep, `npm audit`                                                |
| Paketleme               | electron-builder 26 — NSIS (Windows), dmg/zip (macOS), AppImage/deb (Linux)            |

## Mimari

```
Renderer (src/)
  React çalışma alanı: PDF paneli, AI host placeholder'ları, AI Taslağı, ayarlar
  AiContentController: uzak komutlar ve generation filtreli durum
  hook'lar + window.electronAPI üzerinde TanStack Query
         |  tipli invoke (kanal -> istek/sonuç tipleri)
         v
Preload (electron/preload/)
  contextBridge: açık izin listesi — jenerik invoke(channel, ...) geçidi yok
         |  ipcRenderer.invoke
         v
Main (electron/)
  tipli ipcMain handler'ları; sözleşmedeki her handler'da güvenilir gönderici kontrolü
  özellik modülleri: ai, ai-view, automation, native-messaging,
                     pdf, screenshot, settings, shell-open, toast-overlay,
                     web-session, window
  çekirdek: yapılandırma deposu, CSP, günlükleme, önbellek, güncelleyici
         |
         +--> local-pdf:// protokolü -> yerel PDF dosyaları (izin listesi, bayt aralıkları)
         +--> AiWebContentsViewManager -> WebContentsView / sağlayıcı bölümleri
         |                            uzak komutlar ve olay köprüsü
         +--> remoteContentSecurity -> gezinme, popup, TLS, pano
         +--> permissionPolicy      -> bölüm + kayıtlı kaynak izinleri
         +--> GitHub Releases API  -> güncelleme bildirimi
```

Preload, 68 kanal üzerinde 76 adlandırılmış metot sunar (51 invoke, 17 olay) ve
jenerik kanal geçidi vermez. Ortak sözleşmeler `shared/` altındadır: kanal adları
`shared/constants/ipcChannels.ts`, istek/sonuç haritası
`shared/types/ipcContract.ts`.

Gezinme durumdur, yönlendirme değil: PDF sekmeleri (Zustand) ile yapay zeka
sekmeleri (bölünmüş context'ler arkasında `useState`) birbirinden bağımsızdır.
Yapay zeka siteleri ana sürece aittir: renderer bir kaynak anahtarı gönderir,
ana süreç URL'yi ve bölümü kendi kaydından çözer. Host sahipliği ile içerik yaşam
döngüsü ayrıdır — host'un kaldırılması yalnızca geometriyi bırakır; sekme
kapatma, LRU çıkarma veya uyku görünümü yok eder.

Gönderim önce CDP'yi dener: composer odaklanıp etiketlenir, metin
`Input.insertText` ile yazılır, görseller `DOM.setFileInputFiles` ile eklenir.
CDP uygun değilse üretilen DOM betiği aynı adımları yapar. CDP zaman aşımı o
belgeyi karantinaya alır; böylece yedek yol yarı değişmiş bir sayfaya yazmaz.

Katman sınırları, dependency-cruiser'ın uyguladığı import kuralları ve seçici
kendini onarma akışı için [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) dosyasına
bakın.

## Proje yapısı

```
electron/            Ana süreç
  app/               Giriş noktası, pencere oluşturma, oturum/CSP/güvenlik, IPC bağlantısı
  core/              Yapılandırma deposu, günlükleme, önbellek, güncelleyici, tipli IPC
  features/          Özellik handler'ları (ai, ai-view, automation,
                     native-messaging, pdf, screenshot, settings, shell-open,
                     toast-overlay, web-session, window)
  preload/           contextBridge yüzeyi
  __tests__/         Ana süreç testleri
shared/              Süreçler arası sözleşmeler: IPC kanalları, tipler, sabitler
src/                 Renderer
  app/               Kabuk, sağlayıcılar, uygulama efektleri, AI Taslağı katmanı
  features/          ai, onboarding, pdf, screenshot, settings
  platform/electron/ Uygulama ile window.electronAPI arasındaki adaptörler
  shared/            Paylaşılan arayüz, hook'lar, i18n, stiller, store'lar, lib
  __tests__/         Renderer testleri
config/              Vite, Vitest, tsconfig, dependency-cruiser, jscpd, Semgrep
extensions/          Site oturum köprüsü için Chrome eklentisi
installer/           NSIS özel yükleyici mantığı
scripts/             Geliştirme, derleme ve kalite otomasyonu
security/            Kabul edilmiş denetim istisnaları
docs/                Mimari, kodlama standardı, terminoloji, yol haritası, görseller
```

## Geliştirme

```bash
git clone https://github.com/ozymandias-get/quizlab.git
cd quizlab
npm install
npm run dev          # Vite geliştirme sunucusu + Electron
```

`npm run dev` ana süreci derler, Vite'ı 5173 portunda başlatır (bu uygulama orada
zaten sunuluyorsa yeniden kullanır) ve Electron'u açar. Electron'un stderr
çıktısındaki bilinen Chromium gürültüsünü süzer ve yarım kurulmuş Electron
çalışma zamanını başlatmadan önce onarır. Diğer giriş noktaları:

| Komut                  | Ne yapar                                                        |
| ---------------------- | --------------------------------------------------------------- |
| `npm run dev:web`      | Yalnızca Vite; renderer tarayıcıda sahte API'ye karşı çalışır   |
| `npm run dev:electron` | Arka uç derlemesi, sonra çalışan geliştirme sunucusuna Electron |

Kalite kapıları — hepsi CI'da çalışır:

```bash
npm run typecheck                 # tsc -b (app, node, node.test projeleri)
npm run lint                      # ESLint, uyarı sıfır toleranslı
npm run format:check              # Prettier
npm test                          # Vitest
npm run test:coverage             # Vitest + eşiklerle coverage
npm run ci:check-hygiene          # takip edilen build çıktısı ve taşınabilir olmayan git yolu yok
npm run ci:check-version          # sürüm rozeti + etiket ↔ package.json
npm run ci:check-declarations     # Node tabanı ve bağımlılık tabanları ↔ kurulu ağaç
npm run ci:check-extension-engine # işlenmiş seçici motoru kaynağıyla aynı
npm run check:audit               # üretim bağımlılık uyarıları
npm run check:electron-security   # Electron yüzeyinde Electronegativity
```

Son altısı CI'da bloklayıcıdır; lint, biçim, typecheck ve aşağıdaki analiz
adımlarından ayrıdır.

Analiz araçları:

```bash
npm run analyze:architecture  # dependency-cruiser import kuralları + döngüsel bağımlılıklar
npm run analyze:duplicates    # jscpd
npm run analyze:knip          # knip
npm run analyze:types         # type-coverage
npm run analyze:types:ci      # CI eşiğiyle type-coverage
npm run analyze:css           # stylelint
npm run analyze:file-sizes    # dosya boyutu bütçesi
npm run analyze:semgrep       # Semgrep (semgrep CLI gerektirir)
npm run analyze:security      # Semgrep + npm audit + Electronegativity
npm run analyze:all           # analyze:css ve analyze:file-sizes hariç tümü
```

Commit mesajları [Conventional Commits](https://www.conventionalcommits.org/)
biçimini izler ve Husky `commit-msg` kancasındaki commitlint ile denetlenir.
`pre-commit` kancası önce `ci:check-hygiene` (bloklayıcı), sonra
`ci:check-version`, dosya boyutu ve CSS denetimlerini (bloklayıcı olmayan), en
son lint-staged'i çalıştırır.

## Test

Vitest 5, `vitest.config.mts` içinde iki proje çalıştırır:

- **renderer** — `src/__tests__/` ile DOM kullanan `electron/__tests__/`
  paketleri (automation, ai-view, settings, toast-overlay, window) `jsdom`'da.
- **main** — `electron/__tests__/app`, `/core`, `/preload` ve ai, pdf,
  screenshot, web-session, native-messaging, shell-open `/features` paketleri
  Node'da.

Güncel dosya ve test sayısı için `npm test` çalıştırın; sayılar her commit ile
değiştiği için burada tekrarlanmıyor. Coverage eşikleri kapsam başına uygulanır —
genel olarak %50 satır (ayrı statement, function ve branch tabanlarıyla), ayrıca
`web-session`, `automation`, `core` ve PDF özelliği için daha yüksek tabanlar.
Tam matris
[docs/CODING_STANDARD.md](docs/CODING_STANDARD.md#14-test-kuralları) içindedir.

## Derleme

```bash
npm run build         # renderer + main + preload -> dist/
npm run build:web     # yalnızca renderer, tarayıcı önizlemesi için
npm run build:win     # ardından electron-builder --win  -> release/*.exe
npm run build:mac     # ardından electron-builder --mac  -> release/*.dmg, *.zip
npm run build:linux   # ardından electron-builder --linux -> release/*.AppImage, *.deb
```

Paketleme çıktısı `release/` dizinine gider. Asar içinde `dist/**`, `LICENSE` ve
üretilen `package.json` bulunur; ikonlar ve Chrome eklentisi ek kaynak olarak
dağıtılır. Eklenti ayrıca sürümlerde bağımsız bir zip olarak yayımlanır. Windows
derlemeleri varsayılan olarak imzasızdır; yerel imzalı derleme için `CSC_LINK` /
`CSC_KEY_PASSWORD` (veya `WIN_CSC_LINK`) tanımlayın — ayrıntı için
[docs/windows-installer.md](docs/windows-installer.md). Sürüm iş akışı bugün
imzalama sırlarını aktarmaz.

## CI/CD

`.github/workflows/build.yml` dört iş içerir ve yalnızca sürüm odaklıdır: `v*`
etiketlerinde ve elle `workflow_dispatch` ile çalışır; normal dal push'u veya pull
request bu iş akışını tetiklemez.

1. **quality** (ubuntu-latest, Node 24) — depo hijyeni, bildirim, sürüm ve
   eklenti motoru tutarlılığı, ESLint, Prettier, CSS lint, typecheck,
   dependency-cruiser, knip, coverage'lı testler, type-coverage, kopya kod ve
   döngüsel bağımlılık tespiti, tam build, Semgrep, üretim bağımlılık denetimi ve
   Electronegativity. Yalnızca dosya boyutu denetimi `continue-on-error` ile
   çalışır.
2. **quality-node-26** (ubuntu-latest) — Node 26'da kurulum, typecheck ve testler.
   `build` buna bağlıdır.
3. **build** (windows-latest ve ubuntu-22.04) — Windows ve Linux yükleyicilerini
   üretir ve yapıtları artifact olarak yükler.
4. **release** (ubuntu-latest, yalnızca etiketlerde) — iki yapıt kümesini indirir,
   `quizlab-session-extension.zip` dosyasını ekler ve herkese açık, prerelease
   olmayan bir GitHub Release oluşturur.

`ci:check-version` `v*` etiketini `package.json` ile karşılaştırır ve her iki
README'deki dinamik sürüm rozetini doğrular. Elle tetiklemede 1–3. işler çalışır,
sürüm oluşturulmaz.

## Güvenlik ve gizlilik

Bu derlemenin doğrulanmış özellikleri:

- **İzole renderer** — `contextIsolation: true`, `nodeIntegration: false`,
  `sandbox: true`, `webSecurity: true` ve `webviewTag: false`. Uzak
  `WebContentsView` örnekleri aynı güvenli tercihleri kullanır ve Node erişimi
  yoktur.
- **Ana sürecin yönettiği uzak görünümler** — renderer bir kaynak anahtarı
  gönderir; ana süreç URL'yi ve bölümü kendi kaydından çözer. Tipli IPC sınırlı
  görünüm kimliği, host token'ı, sınır ve komut kabul eder; bölüm, preload,
  WebContents kimliği veya güvenlik tercihi kabul etmez.
- **Uzak içerik politikası** — ana çerçeve gezinmesi HTTPS gerektirir; popup'lar
  reddedilir ve doğrulanmış adres harici tarayıcıya aktarılır; TLS sertifika
  hataları reddedilir; `permissionPolicy` bölüm ve kayıtlı kaynağı denetler; pano
  koruması güvenilir yapıştırmayı korurken programatik erişimi engeller.
- **Dar preload köprüsü** — 68 kanal üzerinde 76 adlandırılmış metot; jenerik IPC
  geçidi yok. `getPathForFile` ve `platform` doğrudan `webUtils`/`process` okur;
  olay kanalları `on()`/`send()` ile sarılır.
- **Gönderici doğrulaması** — ortak IPC sözleşmesindeki her handler ana pencerenin
  ana çerçevesini zorunlu tutar. Toast katmanı ve ekran paylaşımı seçicisi kendi
  WebContents'ini doğrular.
- **CDP sınırlandırması** — otomasyon bir görünüm generation'ı, belge revizyonu,
  URL ve kaynakla sınırlıdır. Zaman aşımı belgeyi karantinaya alır; yedek yol,
  mutasyon veya gönderim eski duruma karşı başlamaz. Yükleme dosyaları uygulamanın
  geçici klasöründe tutulur; görünüm/belge değişiminde ve 24 saat sonra silinir.
- **Analiz yok** — telemetri veya çökme bildirimi SDK'sı paketlenmez ve kullanıcı
  verisi otomatik gönderilmez. Tek otomatik giden istek GitHub Releases
  sorgusudur. Çökme raporları `logs/` altına yazılır; dönen `quizlab-*.log`
  dosyaları 7 gün sonra silinir.
- **PDF teslimi** — `local-pdf://`, süreç içi kayıt deposundaki opak kimlikleri
  çözer, dosyanın izin listesinde olmasını ister, istek kaynağını doğrular ve bayt
  aralıkları sunar.
- **Katı CSP** — paketlenmiş derlemeler ana çerçeveye nonce tabanlı politika
  enjekte eder; geliştirme nonce'suz `unsafe-inline` politikası kullanır. İkisi de
  `frame-src` izin listesi bildirir.
- **Köprü kimlik doğrulaması** — tam eklenti kaynağı, eşleştirme sırrıyla gövde
  üzerinde HMAC-SHA256 ve sabit zamanlı karşılaştırma, 512 KB paket sınırı ve
  çerez alan adı izin listesi. Kurulu ve geliştirme derlemeleri ayrı port
  aralıkları, eklenti kimlikleri, kaynakları, eşleştirme sırları ve kullanıcı
  verisi dizinleri kullanır.

Bunların size **sağlamadığı** şeyler: canlı yapay zeka oturum çerezleri
Chromium'un kendi bölüm deposunda saklanır ve uygulama tarafından şifrelenmez;
derlemeler imzasızdır.

## Dokümantasyon

- [Mimari](docs/ARCHITECTURE.md) — süreç sınırları, IPC, PDF.js ve yapay zeka
  oturumlarının iç işleyişi.
- [Kodlama standardı](docs/CODING_STANDARD.md) — adlandırma, import, test ve
  kalite kapıları.
- [Tasarım sistemi](DESIGN.md) — renk, tipografi, hareket ve bileşen kuralları.
- [Terminoloji](docs/TERMINOLOGY.md) — İngilizce/Türkçe sözlük.
- [Windows yükleyicisi](docs/windows-installer.md) — NSIS, imzalama ve Gezgin
  girdisi.
- [Yol haritası](docs/ROADMAP.md) — aktif çalışma alanları.

## Katkıda bulunma

Kurulum, dal stratejisi, pull request kontrol listesi ve
[docs/CODING_STANDARD.md](docs/CODING_STANDARD.md) içindeki yazım kuralları için
[CONTRIBUTING.md](.github/CONTRIBUTING.md) dosyasına bakın.

## Lisans

[MIT](LICENSE) © Quizlab Reader katkıda bulunanları.
