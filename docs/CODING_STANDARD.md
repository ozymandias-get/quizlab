# Quizlab Reader — Kodlama Standardı

> Bu doküman, `docs/ARCHITECTURE.md` ile birlikte okunmalıdır. Mimari sınırlar orada,
> bu dosya ise **günlük yazım kurallarını** ve kalite kapılarını tanımlar.

## 0. Amaç ve Kapsam

- Tüm `src/`, `electron/`, `shared/` (yani `@app`, `@features`, `@platform`, `@ui`, `@shared`, `@shared-core`, `@electron` alias'larının altı) için bağlayıcıdır.
- Test dosyaları (`__tests__/`, `*.test.*`, `*.spec.*`) bu standarda uyar; sadece test yazımına özel istisnalar ayrıca işaretlenir.
- "Mimari sınır" gereksinimleri `docs/ARCHITECTURE.md`'deki **Import Boundary Rules** ile birebir aynıdır; burada tekrar uygulama detayı verilmez.

## 1. Komut ve Kalite Kapıları (CI Gates)

Aşağıdaki komutlar bir pull request açmadan ve her sürüm etiketinden önce temiz geçmelidir. Hepsi `package.json` script'leridir.

| Amaç                 | Komut                               | Kabul Kriteri                                                                                    |
| -------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------ |
| Format kontrolü      | `npm run format:check`              | Tüm kaynak dosyalar Prettier uyumlu.                                                             |
| Lint                 | `npm run lint`                      | `--max-warnings=0` ile hatasız.                                                                  |
| Tür denetimi         | `npm run typecheck`                 | `tsc -b` hatasız (3 referans: app/node/node.test).                                               |
| Test                 | `npm test`                          | Yapılandırılmış tüm test dosyaları hatasız tamamlanır.                                           |
| Repo hijyeni         | `npm run ci:check-hygiene`          | `dist/`, `release/`, `coverage/`, `.cache/` gibi build çıktısı ve ters bölü içeren git yolu yok. |
| Sürüm tutarlılığı    | `npm run ci:check-version`          | Sürüm rozeti biçimi geçerli + tag `package.json` ile eşleşir.                                    |
| Bildirim tutarlılığı | `npm run ci:check-declarations`     | Node tabanı ve bağımlılık tabanları kurulu ağaçla eşleşir.                                       |
| Eklenti motoru       | `npm run ci:check-extension-engine` | İşlenmiş seçici motoru kaynağıyla birebir aynı.                                                  |
| Bağımlılık denetimi  | `npm run check:audit`               | Bağımlılık ağacında yüksek/critical CVE yok.                                                     |
| Semgrep              | `npm run analyze:semgrep`           | Production kaynaklarda ERROR severity yok.                                                       |
| Electron hardening   | `npm run check:electron-security`   | Electronegativity HIGH/CRITICAL yok.                                                             |
| Dosya boyutu         | `npm run analyze:file-sizes`        | Hook/component ≤ 650 satır, diğer ≤ 700 satır.                                                   |
| CSS denetimi         | `npm run analyze:css`               | Stylelint kurallarına uygun.                                                                     |

> `ci:check-version` bir `app/version.ts` dosyasıyla karşılaştırma yapmaz. Script
> iki şeyi denetler: `README.md` / `README_TR.md` içindeki sürüm rozetinin
> `shields.io/badge/dynamic/json` biçiminde olması ve CI'da push edilen
> `v*` tag'ının `package.json` sürümüyle eşleşmesi.

Yerel geliştirmede pre-commit hook (`.husky/pre-commit`) önce `ci:check-hygiene` (bloklayıcı), sonra `ci:check-version`, dosya boyutu ve CSS denetimlerini (bloklayıcı olmayan) çalıştırır; en son lint-staged devreye girer. Büyük commit öncesi mutlaka `npm test` ve `npm run typecheck` da çalıştırılmalıdır.

## 2. TypeScript Kuralları

- `tsconfig` `strict: true`, `noImplicitAny: true`, `noUnusedLocals: true`, `noUnusedParameters: true` ile gelir; bunlar bilinçli gevşetilmez.
- `any` **yasak**:
  - Üretim kodunda (`src/`, `electron/features/`, `electron/app/`, `electron/core/`, `shared/`) `any`, `as any`, `: any` kullanılmaz.
  - Üçüncü parti JSX augmentation yetersizse, augmentation'ı `src/shared/types/global.d.ts` içinde düzeltmek tercih edilir; cast ikinci tercihtir.
- `@ts-ignore`, `@ts-nocheck`, `eslint-disable`, `// @ts-expect-error` **yasak**; bir istisna zaten varsa üzerinde gerekçe + link olmalıdır.
- `any` tipi ESLint kuralı (`@typescript-eslint/no-explicit-any`) ile **error** seviyesinde engellenir. Bilinen istisnalar (logger ve mevcut dar kapsamlı tip adaptörleri) `eslint.config.mjs` içinde ayrıca tanımlanmıştır.
- `console.*` üretim kodunda **yasaktır** (`no-console` ESLint kuralı). Yalnızca `console.warn` ve `console.error`'a izin verilir. Test dosyaları, `scripts/` ve logger shim'leri istisnadır.
- Tip-only import'lar her zaman `import type { … }` ile yazılır; inline `import { type Foo }` yalnızca aynı modülden hem tip hem değer alınıyorsa kullanılır.
- Tip import'u `import { ensureErrorMessage } from '@shared/lib/errorUtils'` gibi çalıştırma yan etkisi olmayan saf fonksiyonlar için `unknown` parametreyle imzalanır; tüketicide `catch (err) { ensureErrorMessage(err, 'fallback') }` kalıbı kullanılır.

## 3. Import Sırası ve Alias Politikası

ESLint `no-restricted-imports` ile şunları zorunlu kılar:

- `@src/*` alias'ı yasak (`legacySrcAliasPattern`). Doğru alias: `@app`, `@features`, `@shared`, `@shared-core`, `@platform`, `@ui`, `@electron`.
- Renderer tarafı `electron` modülünü doğrudan import edemez; sadece `@platform/electron` üzerinden (`createBrowserElectronApi` / `useElectron*` hook'ları).
- `shared/` (cross-process) `electron` modülünü import edemez; `@electron/*` veya `electron` da yasak (uyarı).
- `@features/<x>/ui|model|api|hooks|lib` alt yolları **feature dışından** private. Dışarıdan erişim mutlaka `@features/<x>` barrel'ı üzerinden olur.

**Import sırası (`eslint-plugin-simple-import-sort` ile otomatik):**

`npm run lint -- --fix` çalıştırıldığında import'lar aşağıdaki sıraya göre otomatik düzenlenir:

1. `"^\0"` — yan etki import'ları (side-effect imports)
2. `"^node:"` — Node.js standart kütüphanesi
3. `"^@shared-core"` — cross-process tipler/sabitler
4. `"^@electron"`, `"^@platform"` — platform katmanı
5. `"^@features"` — feature barrel'ları
6. `"^@(app\|ui\|shared)"` — app shell, UI, shared yardımcılar
7. `"^@?\\w"` — üçüncü parti paketler
8. `"^\\.\\."`, `"^\\."` — göreceli import'lar (ebeveyn, aynı dizin)

Her grup içinde import'lar alfabetik sıralanır. Test dosyalarında (`__tests__/`, `*.test.*`, `*.spec.*`) `vi.mock` hoisting sorunları nedeniyle bu kural devre dışıdır. Test dosyalarında import grupları arasında boş satır bırakılmamalıdır.

## 4. Feature Mimari Kuralları (Özet)

- Her feature'ın `index.ts` barrel'ı **tek** public yüzeydir. Dış tüketiciler sadece buradan import alır.
- Bir feature, başka bir feature'ın **barrel'ından** import alabilir; başka feature'ın alt klasörüne (`@features/y/lib/...`, `@features/y/ui/...` vs.) doğrudan erişemez.
- Cross-feature ihtiyaç: ya hedef feature'a yeni bir barrel export'u eklenir, ya da paylaşılan mantık `@shared/lib` veya `@shared-core/types` altına taşınır.
- `src/features/<x>/ui`, `model`, `api`, `hooks`, `lib` klasörleri feature içindeki katmanlardır. Testler bu klasörlere girip derinlemesine import alabilir; üretim kodu ise sadece barrel üzerinden dışarı çıkar.
- Feature içi cross-import istisnası: `ui/components/pdfPlaceholder/types.ts` gibi yeniden dışa aktarım (re-export) amaçlı ince barrel'lar kabul edilir, ancak ana barrel'ın (`@features/<x>`) hâlâ tüm tipleri dışa aktarması esastır.

## 5. Naming Conventions

| Varlık                     | Kural                                                                                                                                                                                                                                                                                                                                                                               | Örnek                                                                                    |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| React component            | `PascalCase`                                                                                                                                                                                                                                                                                                                                                                        | `PdfViewer`, `AiSendComposer`                                                            |
| Hook                       | `useCamelCase`                                                                                                                                                                                                                                                                                                                                                                      | `useAiSender`, `usePdfTabStore`                                                          |
| Store (Zustand)            | `use<Feature>Store`                                                                                                                                                                                                                                                                                                                                                                 | `usePdfTabStore`                                                                         |
| Provider/Context hook      | `use<Context>`, context value `use<Context>Value`                                                                                                                                                                                                                                                                                                                                   | `useToastActions`, `useLanguage`                                                         |
| Service/Handler            | `register<Domain>Handlers` (electron), `use<Domain>Api` (renderer)                                                                                                                                                                                                                                                                                                                  | `registerAiConfigHandlers`, `useAiApi`                                                   |
| Sabitler (modül düzeyinde) | `SCREAMING_SNAKE_CASE`                                                                                                                                                                                                                                                                                                                                                              | `STORAGE_KEYS`, `IPC_CHANNELS`, `PDF_ZOOM_STEP`                                          |
| Tür (type/interface)       | `PascalCase`, `I` prefix'i YOK                                                                                                                                                                                                                                                                                                                                                      | `AiConfig`, `PdfTab` (✅), `IAiConfig` (❌)                                              |
| Enum/Union sabitleri       | `PascalCase` string union                                                                                                                                                                                                                                                                                                                                                           | `SubmitMode = 'click' \| 'enter_key' \| 'mixed'`                                         |
| Dosya adı                  | **İki katmanlı kural:** 1) UI primitive'ler (`src/shared/ui/components/primitives/` ve `src/app/components/ui/`) = `kebab-case.tsx` (örn. `button.tsx`, `icon-button.tsx`, `confirm-dialog.tsx`). 2) Feature / layout / composite component'ler = `PascalCase.tsx` (örn. `PdfViewer.tsx`, `AiSession.tsx`, `SettingsModal.tsx`). Hook/lib/type/constants dosyaları = `camelCase.ts` | `button.tsx` + `PdfViewer.tsx`; `useAiSender.ts`, `errorClassifier.ts`, `ipcChannels.ts` |
| Genel isimlerden kaçın     | `data`, `value`, `item`, `temp`, `tmp`, `result`, `handler`, `utils`, `helpers` tek başına isim olmaz                                                                                                                                                                                                                                                                               | `aiRegistry`, `selectionColor`, `sessionConfig` ✅                                       |

- `utils/` veya `helpers/` adlı klasör **önerilmez**; bunun yerine `<domain>Utils.ts` veya doğrudan `<feature>/lib/<concern>.ts` adlandırması yapılır (örn. `electron/features/automation/utils/dom/` yerine `electron/features/automation/lib/dom/` hedeflenir).
- `handler` adı tek başına yasak değildir; ama bir IPC handler'ı adlandırırken **kaynak/tür** belirtilir: `aiConfigHandlers.ts`, `screenshotHandlers.ts` ✅; `handlers.ts` (tek başına) ❌.
- **Dosya adı iki katmanlı kuralın gerekçesi:** kütüphane kökenli UI primitive'leri kütüphane kökenli `kebab-case.tsx` geleneğini korur; feature ve composite component'ler React ekosisteminin yaygın teamülü olan `PascalCase.tsx` kullanır. Utilities, hooks, types ve constants dosyalarında `camelCase.ts` esastır (`ipc-channels.ts`, `browser-api-utils.ts` gibi kebab-case util/constants dosyaları ❌ — `ipcChannels.ts`, `browserApiUtils.ts` ✅).
- **Primitive'lerin katmanı:** `src/shared` katmanının kendisi üzerine kurduğu primitive'ler (`button`, `icon-button`, `tooltip`) `src/shared/ui/components/primitives/` altındadır; yalnızca app katmanının kullandığı primitive'ler `src/app/components/ui/` altında kalır. Bir primitive'i `src/shared` kullanıyorsa orada bulunmalıdır — üst katmana bağımlılık `shared-no-app` (dependency-cruiser) ve `no-restricted-imports` (eslint) kurallarıyla engellenir.
- Klasör + aynı adda dosya ikilemi (örn. `aiConfigHandlers.ts` dosyası **ve** `aiConfigHandlers/` klasörü) kurulmaz; bir domain ya tek modül dosyası (`<domain>Handlers.ts`) ya da klasör + doğrudan modül/barrel import'u ile temsil edilir. Kök seviyeye 70 baytlık re-export köprü stub'ları yazmak yasaktır.
- Test dosyaları `<konu>.test.ts(x)` veya `<konu>.test-helpers.ts(x)` (yardımcı paylaşılan test kodu için) kalıbını izler.
- **Boolean değişkenler** `is`, `has`, `can`, `should` ile başlar: `isOpen`, `hasPermission`, `canSubmit`, `shouldRetry` ✅; `open`, `permission`, `submit`, `retry` ❌.
- **Event handler'lar** `handleAction` formatında olur: `handlePageSettled`, `handleConfigSave`, `handleZoomIn` ✅; `pageSettled`, `configSave`, `zoomIn` ❌ (handler olmadığında serbest).

### Fonksiyon Bildirim Stili

Tutarlılık için proje genelinde tek stil tercih edilir:

- **Export edilen fonksiyonlar**: `export function name()` — function declaration kullanılır. Arrow function only tek satırlık basit getter/setter'larda kabul edilir (örn. `export const getFoo = () => foo`).
- **Export edilmeyen iç fonksiyonlar**: `function name()` veya `const name = () => {}` serbesttir; ama aynı dosya içinde tutarlı olunur.
- **Aynı dosyada karışık stil yasak**: Bir dosyada tüm export'lar `function` veya tümü `const arrow` olur. İkisi birden aynı dosyada kullanılmaz.

### Import Path Politikası (Alias vs Göreceli)

Electron ana süreci (`electron/`) ve `shared/` dosyalarında import yolu stratejisi:

- **`shared/` (cross-process)**: Alias kullanmaz; göreceli yol ile import yapılır (örn. `../constants/ipcChannels`). `@shared-core/*` alias'ı **yalnızca renderer tarafında** kullanılır.
- **`electron/`**: Ayni mantık — `../../shared/...` göreceli yollar tercih edilir. Ancak `@shared-core/types` gibi type-only importlarda alias da kabul edilir (mevcut kodda her iki stil de mevcuttur; bir dosya içinde tutarlı olunması yeterlidir).
- **`src/` (renderer)**: Alias zorunludur; göreceli import yalnızca aynı feature/modül içindedir.

### Sabit Obje Tanımları (`as const`)

Modül düzeyindeki sabit nesneler **her zaman** `as const` ile tanımlanır:

```ts
// ✅ Doğru — literal type inference sağlar
export const IPC_CHANNELS = { SELECT_PDF: 'select-pdf', ... } as const

// ❌ Yanlış — string olarak inference edilir
export const IPC_CHANNELS = { SELECT_PDF: 'select-pdf', ... }
```

Bu kural `STORAGE_KEYS`, `IPC_CHANNELS`, `SCREENSHOT_TYPES`, `APP_CONFIG` gibi tüm sabit nesneleri kapsar. `as const` yalnızca compile-time etkiye sahiptir; runtime davranışını değiştirmez.

## 6. Component Kuralları

- Componentler **fonksiyonel** olur; default export tercih edilir, adlandırılmış export sadece barrel'a yönlendirme içindir.
- `memo(...)` sadece:
  1. Aynı referansla alt component'e geçirilen prop paketleri (örn. `resizeHandlers`),
  2. Kanıtlanmış re-render pahalılığı (büyük DOM ağacı, animasyon, native görünüm host ölçümü) için kullanılır.
  - "Her ihtimale karşı" `memo` yasak; PR review'da gerekçe yorumu aranır.
- `useMemo`/`useCallback` benzer şekilde: ya gerçek bir referans stabilizasyonu (memo'lu alt component, dependency array'i olan effect) ya da gerçek bir hesap pahalılığı. Aksi halde yazılmaz.
- `useEffect` kullanımı:
  - Bağımlılık dizisi **her zaman açıkça** yazılır; boş `[]` yalnızca mount/unmount effect'leri içindir.
  - Effect içinden `setState` zinciri yalnızca event→state→effect akışını zorunlu kıldığında kullanılır; doğrudan olay işleyicisinde çağrılabilir mi diye önce düşünülür.
  - Cleanup fonksiyonu: listener, interval, observer, AbortController, timeout, Promise iptali — her biri için yazılır.
  - Bir kontrol yalnızca mimari bir zorunluluk nedeniyle koşulsuz kalmak zorundaysa koşullulaştırılmaz; gerekçesini taşıyan kalıcı bir yorumla bırakılır (`src/features/pdf/text/extractSelectedText.ts:49` — "The check is unconditional: with no text layer mounted there is no PDF text to select").
- Render sırasında yan etki yasak: `fetch`, `localStorage.setItem`, `Date.now()`-kritik zaman damgası gibi şeyler effect veya olay işleyicisine taşınır.

## 7. Hook Kuralları

- Hook isimleri `use` ile başlar; React hook'ları sadece React component veya başka hook içinden çağrılır.
- Hook parametreleri: tek options objesi (>= 3 alan varsa) veya sıralı zorunlu argümanlar (<= 2 zorunlu alan). Karışım önerilmez.
- Hook dönüş tipi: ya primitive/obj değer, ya `(value, …handlers)` tuple. Çok uzun obje döndüren hook'lar bölünür.
- TanStack Query hook'ları `useElectronQuery` / `useElectronMutation` (`src/platform/electron/useElectron.ts`) üzerinden yazılır:
  - Hata mesajı `errorMessage` opsiyonu ile i18n'li verilir.
  - `showErrorToast: false` yalnızca tüketicinin kendine özgü hata mesajı göstermesi gerektiğinde kullanılır (`useSaveAiConfig({ suppressErrorToast: true })`).
  - Domain-spesifik başarı toast'ı ihtiyaç varsa mutation `onSuccess`'inde `useToastActions().showSuccess` + `t('…')` ile tetiklenir.

## 8. State Yönetimi

- **Yerel state**: `useState`, `useReducer`.
- **Cross-component state (renderer)**: Zustand store; feature içinde `src/features/<x>/store/`, app düzeyinde `src/app/providers/<x>/`.
- **App-wide workspace (tabs/presence)**: `src/app/providers/ai-context` split-context (15 dar slice) — re-render izolasyonu için onaylı istisna; Zustand'a toplu taşıma yüksek regresyon riski nedeniyle RFC gerektirir (STD-005).
- **Server state**: TanStack Query (`@tanstack/react-query`); mutasyon/hook sarmalayıcıları yalnızca `@platform/electron/api` altında.
- **Cross-process state**: `@shared-core/types` içindeki tipler + IPC contract (`shared/types/ipcContract.ts` + `IpcInvokeRequestMap`).
- Persist gereken store'larda `persist` + `partialize` + `version` + `migrate` kalıbı kullanılır; `localStorage` doğrudan yazılmaz, `useLocalStorage` (`src/shared/hooks/useLocalStorage.ts`) veya store persist tercih edilir.

## 9. Service / IPC Layer (Electron)

- Her domain için tek handler dosyası: `electron/features/<x>/<x>Handlers.ts` (örn. `aiConfigHandlers.ts`, `screenshotHandlers.ts`).
- `electron/app/ipcHandlers.ts` aggregator'ı tüm handler'ları tek noktada `ipcMain.handle(...)` ile bağlar. **Ek `ipcMain.handle/on` çağrıları doğrudan handler dosyalarında yapılmaz.**
- Her handler'da:
  1. `hasTrustedIpcSender(event)` ilk satır olarak (`electron/core/ipcSecurity.ts`). **Bu kural `ipcMain.handle` VE `ipcMain.on` handler'ları için geçerlidir.** `ipcMain.on` handler'larında `event` tipi `IpcMainInvokeEvent` değil `IpcMainEvent`'tir; ikisi de `.sender` alanını paylaştığı için `aiViewHandlers.ts` içindeki `AI_VIEW_SYNC_HOST` dinleyicisindeki gibi aynı çağrı kullanılabilir.
  2. Payload doğrulaması: feature içi `sanitize*` fonksiyonları ve `unknown` üzerinden katı tip kontrolleri (`aiConfigSanitize.ts` örnek kalıbı; katı boolean için `value === true` kontrolünün aynısı).
  3. Hata: `Logger.error` + IPC tarafında `throw new Error('user_message_key')` veya `result` discriminated union.
  4. `Logger.error` kullanımı (henüz `console.error` kalan yerler için de hedef).

- Renderer tarafı: her domain için `src/platform/electron/api/use<Domain>Api.ts`. Asla doğrudan `window.electronAPI` çağrısı yapılmaz; `useElectron*` üzerinden.
- Preload'da API exposure: `electron/preload/index.ts`; her yeni IPC kanalı için `shared/constants/ipcChannels.ts` + `shared/types/ipcContract.ts` + `shared/types/electronApi.ts` üçlüsü birlikte güncellenir (tek sözleşme kaynağı).

## 10. Error Handling

- **Catch parametresi `unknown`** olur; `catch (err: any)` yasak.
  - Mesaj çıkarmak için `ensureErrorMessage(err, fallbackKey)` (`@shared/lib/errorUtils`) kullanılır.
  - Tek satırlık inline erişimde `err instanceof Error ? err.message : '…'` kalıbı da kabul edilir.
- **Bilerek yutulan hata** üç kalıptan biriyle yazılır:
  1. `try { … } catch (err) { reportSuppressedError('scope.tag', { cause: err }) }` — issue-report buffer'a düşer.
  2. `try { … } catch { /* expected: … */ }` — yanına **açıklayıcı tek satır yorum**.
  3. `try { … } catch { Logger.debug('…') }` — yalnızca selector engine / `MutationObserver.disconnect()` gibi tarayıcı API'lerinin "expected to throw" senaryolarında.
- **Kullanıcıya gösterilecek hata**:
  - Toast: `useToastActions().showError(key)` + `errorMessage`/`title` opsiyonu (i18n).
  - Inline alan: form / picker gibi yerlerde kendi mesajı, `useSaveAiConfig({ suppressErrorToast: true })` kalıbı.
- Renderer'da `console.error` doğrudan çağrılmaz; `Logger.error` kullanılır (issue buffer'a yazar).

## 11. Logging (Logger)

- `@shared/lib/logger.ts` içindeki `Logger.{info,warn,error}` her yerde tercih edilir.
- `console.*` kullanımı:
  - Test dosyalarında (geçici spy amaçlı) serbesttir.
  - Üretim kodunda **yasak** (electron handler'ları, renderer component'leri, i18n, vs.).
  - Tek istisna logger uygulamasının kendisidir (`src/shared/lib/logger.ts`); bkz. "Bilinen ve Kalıcı İstisnalar".
- Electron ana sürecinde `Logger` (`electron/core/logger.ts`) zorunludur. Bu, `src/shared/lib/logger.ts` API'sini birebir yansıtan saf bir yeniden-export shim'idir (dosya 21 satır; `Logger`, `reportSuppressedError`, `getRecentElectronLogs`, `redactSensitive` ve `initLogger`/`flushToDisk`). Sebep: TypeScript project reference sınırı — renderer `app` projesinde, electron `node`/`node.test` projelerinde değil.
  - Yeni hata yolları `Logger.warn` / `Logger.error` / `Logger.info` ile yazılır.
  - `reportSuppressedError` de aynı shim'den import edilir.
  - **Göç hedefi**: `src/shared/lib/logger.ts` ile `electron/core/logger.ts` birleştirilip `shared/lib/logger.ts` (cross-process) konumuna taşınacak. Bu yapıldığında import path'leri tek seferde güncellenir; API değişmez.
  - `console.*` üretim kodunda **yalnızca** `src/shared/lib/logger.ts` içinde kullanılabilir (uygulamanın kendisi). Diğer tüm electron dosyaları `Logger` kullanır.

## 12. Async / Promise Kuralları

- Zincir `.then().then().catch()` yerine her zaman `async/await` tercih edilir.
- Zorunlu olmadıkça fire-and-forget `void promise` yapılmaz; edilirse `.catch(Logger.error)` veya `reportSuppressedError` ile bağlanır.
- İptal/abort gerekli yerlerde `AbortController` + `AbortSignal` kullanılır; 60 sn gibi timeout'lar hard-coded değil, sabittir (`@shared/constants` veya `aiSenderSupport.ts` içindeki modül sabitleri).
- `Promise.all` paralel, `Promise.allSettled` "bazıları başarısız olsa da devam et" senaryolarında; aralarında seçim gerekçe yorumu ile yazılır.

## 13. Stil ve UI Kuralları

- **Tailwind utility class** her zaman önceliklidir. `style={{ ... }}` yalnızca:
  1. Dinamik renk/konum (color picker, panel genişliği/konumu, canvas animasyonu).
  2. `data-*` attribute ile conditional style geçişi.
  3. Üçüncü parti kütüphanenin iç API'sinin zorunlu kıldığı durum (örn. PDF.js metin/annotation katmanlarının beklediği `--total-scale-factor` custom property, `NativePdfViewer.tsx:149`).
  - Bu üçü dışında `style` attribute'u PR review'da geri çevrilir.
- Renk paleti: Tailwind v4 `@theme` bloğu `src/shared/styles/index.css` içinde tanımlıdır; repo'da `tailwind.config.js` **yoktur** (Tailwind `@tailwindcss/vite` plugin'i ile yüklenir). Yeni renk eklenirse `@theme` bloğuna eklenir, hex literal JSX/CSS içinde yazılmaz.
- `cn(...)` her zaman `@shared/lib/uiUtils`'tan alınır; `clsx`/`classnames` doğrudan kullanılmaz.
- Tailwind utility class'ları `prettier-plugin-tailwindcss` ile otomatik sıralanır (`npm run format`). `w-4 h-4` yerine `h-4 w-4` şeklinde düzenlenir.
- CSS dosyaları `npm run analyze:css` (Stylelint) ile denetlenir. `package.json#stylelint` yapılandırması projenin mevcut CSS kod stiline uyumludur.
- Animasyonlar CSS utility'leriyle (`animate-surface-in`, `animate-fade-in`, `motion-*`) yazılır; `prefers-reduced-motion` tercihi `_animations.css` içindeki global kural tarafından karşılanır.
- Erişilebilirlik: interaktif elementlerde `aria-*`, `role`, klavye etkileşimi, odak halkası zorunludur; `react/no-danger` ESLint kuralı warn seviyesindedir, üretim kodu `dangerouslySetInnerHTML` ile yazmaz.

### CSS Token Sistemi

Proje, Tailwind v4 `@theme` ile tanımlanmış merkezi bir token sistemine sahiptir.

**Z-index tokenları** (`src/shared/styles/index.css`):

| Token                                     | Değer           | Kullanım                      |
| ----------------------------------------- | --------------- | ----------------------------- |
| `--z-negative-2` / `--z-negative-1`       | -2 / -1         | Glow / panel gölge katmanları |
| `--z-panel-resizer`                       | 40              | Panel divider                 |
| `--z-dropdown` / `--z-overlay`            | 100 / 200       | Menü / overlay katmanı        |
| `--z-modal` / `--z-toast` / `--z-tooltip` | 300 / 400 / 500 | Modal / toast / tooltip       |

`@utility` sınıfları: `z-dropdown`, `z-overlay`, `z-modal`, `z-toast`, `z-tooltip`

**Transition süre tokenları:**

| Token                   | Süre  | Kullanım              |
| ----------------------- | ----- | --------------------- |
| `--duration-fast`       | 90ms  | Çok hızlı geçişler    |
| `--duration-normal`     | 150ms | Standart hover/geçiş  |
| `--duration-slow`       | 200ms | Panel açılışları      |
| `--duration-slower`     | 260ms | Opacity geçişleri     |
| `--duration-deliberate` | 360ms | Belirgin animasyonlar |

`@utility` sınıfları: `motion-fast`, `motion-normal`, `motion-slow`, `motion-slower`, `motion-deliberate`, `ease-standard`

**Gölge sistemi:** Renk ve gölge kararları `src/shared/styles/modules/_theme.css` içindedir; bileşenler HeroUI'nin semantik değişkenlerini (`--surface-shadow`, `--overlay-shadow`, `--field-shadow`) okur.

**Kaydırma çubuğu renk tokenları** (`_theme.css`):

- `--app-scrollbar-thumb`: Scrollbar thumb rengi (light/dark uyumlu)
- `--app-scrollbar-thumb-hover`: Hover durumu

**Motion:** `prefers-reduced-motion: reduce` tercihi `_animations.css` içindeki global kural tarafından karşılanır: animasyon ve geçiş süreleri sıfıra yaklaştırılır, gecikmeler kaldırılır. Ayrı `motion-ok:` / `motion-not:` variant'ları yoktur.

### Yazım Kuralları

1. Yeni CSS değerleri eklerken önce mevcut token'ları kontrol edin
2. Hardcoded `rgba()` / `hsla()` yerine token kullanın
3. Z-index değerleri için asla magic number kullanmayın, `var(--z-*)` veya `z-*` utility sınıflarını tercih edin
4. Transition süreleri için `var(--duration-*)` kullanın
5. Yeni CSS dosyaları eklerken `src/shared/styles/modules/` altında `_` prefix ile ekleyin ve `index.css`'e `@import` edin

## 14. Test Kuralları

- Vitest (`npm test`) ana test runner'ıdır. `vitest.config.mts` içindeki `test.projects` iki proje tanımlar: `renderer` (`src/__tests__/**` ve DOM kullanan `electron/__tests__/**` paketleri) jsdom'da, `main` (`electron/__tests__/app`, `/core`, `/preload` ve `/features/{ai,pdf,screenshot,web-session,native-messaging,shell-open}`) Node ortamında çalışır. Global kurulum `src/__tests__/setup.ts` (jest-dom, i18n, `ResizeObserver`/`matchMedia` stub'ları, `electron` mock'u, `afterEach` içinde `vi.restoreAllMocks()`).
- Konum: `src/__tests__/...` (paylaşılan test kodu) ve `<source>/__tests__/...` (kolokasyon). Testler kaynak dosyaya bitişik tutulur.
- Paylaşılan test kodu, üreticisiyle aynı klasörde durur: `src/__tests__/features/pdf/native/nativeViewerHarness.tsx` ve `src/__tests__/features/ai/selectorRepair/repairStore.test-helpers.ts` gibi `-harness`, `-double`, `.test-helpers` veya `mockState.ts` adlı dosyalar kabul edilir. Merkezî bir `helpers/` klasörü yoktur ve eklenmemelidir: tek kullanıcısı olan bir yardımcıyı merkezileştirmek, onu okuyan testin yerine bir indirme adımı koyar. Yardımcı gerçekten en az üç test dosyası tarafından paylaşılıyorsa ve alan özeliyse o klasörde tutulur.
- `useElectronQuery`/`useElectronMutation` testlerinde Electron API mock'u, testin kendi `__mocks__`/`mockState` dosyasından veya `src/__tests__/setup.ts` içindeki `electron` mock'undan sağlanır.
- Coverage threshold'ları `vitest.config.mts` içinde tanımlıdır. Sıra: lines / statements / branches / functions. Global taban `50/48/41/47`; kapsam bazlı override'lar `electron/features/web-session 60/59/56/46`, `**/features/pdf 59/55/50/50`, `electron/features/automation 57/57/55/45`, `electron/core 43/41/37/48`. Bu eşikler bilinçli olarak aşağı çekilmez; yeni feature için eşik eklenir.
- IPC contract testi (`electron/__tests__/core/ipcContract.test.ts`) **tip düzeyinde** sözleşmeyi doğrular; yeni IPC kanalı eklenirken bu teste de karşılık düşen vaka eklenir.
- Testlerde `any` kabul edilebilir; ancak test edilen davranışın asıl dış yüzeyini (public API) test etmek tercih edilir. İç implementasyon detayına bağlanan testler kırılgan kabul edilir.

### Test Dosyası İsimlendirme

- `describe` blokları **davranış odaklı** olur; implementation detail içermmez.
- Üst düzey `describe`: `<ModülAdı>` (sadece modül adı, "Component" veya "Hooks" eki eklemez).
- İç `describe`'ler: gruplama için kullanılır (`'with empty state'`, `'when user clicks save'`).
- `it`/`test` isimleri **davranış belirtir**: `it('renders nothing when closed')`, `it('saves config on submit')`.

```ts
// ✅ Doğru
describe('useLocalStorage', () => {
  describe('with string values', () => {
    it('returns initial value when storage is empty', () => { ... })
    it('updates value when setter is called', () => { ... })
  })
})

// ❌ Yanlış
describe('useLocalStorage Hooks', () => {
  it('should return initial value when storage is empty', () => { ... })
})
```

### Test Yardımcıları

Yardımcı, üreticisiyle aynı klasörde yaşar ve konudan konuya gider — tek bir
`testHelpers.ts` çöp yığını olmaz:

```ts
// ✅ Doğru: PDF viewer testleri üç klasörde de aynı harness'i kullanır
import { NativeViewerHarness, createFakeDocument } from './nativeViewerHarness'

// ✅ Doğru: yalnızca bu klasördeki üç test kullanır
import { mockState } from './mockState'
```

Tek kullanıcısı olan bir yardımcıyı ayrı bir dosyaya taşımak, onu okuyan testin
yerine bir indirme adımı koyar ve dosya sayısını artırır; bu yüzden `helpers/`
klasörü yoktur.

Alan özelinde mock'lar testin kendi yanında tutulur; örnekler için
`src/__tests__/app/providers/AppToolContext/mockState.ts`,
`src/__tests__/features/ai/hooks/useAiSender/mocks.tsx` ve
`src/__tests__/hooks/aiContent/aiViewFocusHandoff.test.tsx` dosyalarına bakın.

## 15. Dosya / Modül Organizasyonu

- Bir dosya 700 satırı aştığında bölünür. Hook (`use*.ts`) ve component (`*.tsx`) dosyaları için denetim sınırı 650 satırdır; bu ikisi "rahat" sınır olarak 250–400 satır bandında tutulmalı, denetim sınırına dayanmadan bölünmelidir.
- Bu kural `npm run analyze:file-sizes` ile denetlenir; CI'da `scripts/check-file-sizes.mjs` çalışır ancak `continue-on-error: true` ile engelleyici değildir. Sabitler: `GENERAL_LIMIT = 700`, `COMPONENT_HOOK_LIMIT = 650`.
- Bir modül **tek bir sorumluluğa** sahip olur; "util-collection" modülleri (`utils.ts`, `helpers.ts`, `common.ts`) yasak.
- Re-export amaçlı `types.ts` veya `public.ts` gibi ince barrel'lar kabul edilir; ancak ana barrel her zaman tek gerçek kaynaktır.
- `index.ts` barrel'ları sadece export içerir; default export re-export etmez, yorum/JSdoc dışında başka şey barındırmaz.

## 16. Güvenlik ve Sözleşme (Özet)

- Renderer hiçbir zaman `nodeIntegration`, `contextIsolation=false`, `webSecurity=false` ile yüklenmez (`electron/app/window/windows.ts`).
- Uzak içerik yalnızca ana süreçte oluşturulan güvenli `WebContentsView` içinde çalışır; `webviewTag: false` korunur. Renderer `AiContentController` ve tipli IPC kullanır, bölüm veya WebContents kimliği seçmez.
- Host unmount yalnızca detach eder; sekme kapanması, LRU çıkarma ve uyku destroy eder. Yeni generation ilk yükleme durumunu sıfırlar.
- Her IPC handler `hasTrustedIpcSender(event)` ile başlar.
- Kullanıcıdan gelen HTML/metin render edilmeden önce `sanitize*` veya `DOMPurify` benzeri geçitten geçirilir.
- Dependency audit: `npm run check:audit` bir pull request açmadan önce temizdir. Bağımlılık ağacı `npm ls --omit=dev` ile belirlenir; dev araçları (eslint, electron-builder, vite) gate'e girmez.
- Kabul edilmiş **production advisory istisnası yoktur**; `security/audit-exceptions.json` boştur. Geçmişte tek istisna `pdfjs-dist` içindeki CVE-2024-4367 / GHSA-wgrm-67xf-hhpq idi ve PDF.js göçünde, kurulu sürüm etkilenen aralığın (`<=4.1.392`) dışına çıktığı için **silindi** (yeniden tarihlenmedi — istisnanın advisory'si artık raporlanmadığı için kendisi de gate'i kırar). Checker; advisory id, kurulu sürüm, son kullanma tarihi ve "artık raporlanmıyor" durumlarında ayrı ayrı başarısız olur, böylece istisna gerekçesiz yaşayamaz.
- Semgrep: `npm run analyze:semgrep` yalnız production kaynakları tarar ve `--error` kullanır; test dosyalarındaki `eval` kullanımları gate dışıdır.
- Electronegativity: `npm run check:electron-security` HIGH/CRITICAL bulguda durur. Reviewed baseline 14 MEDIUM + 1 LOW'dur.

## 17. Performans Kuralları

- **N+1 sorgu**: Listeleme component'leri her satır için tek tek IPC çağırmaz; toplu çağrı + `useQuery` ile cache.
- **Pagination**: Liste endpoint'leri (varsa) sayfalı; ileride tüm liste gerekiyorsa limit + cursor sözleşmesi.
- **Senkron engelleyen iş**: 50 ms+ süren her şey `async` veya web worker.
- **Re-render**: parent memo'su olmadan tüketilen prop paketleri ya düz primitive olur ya context üzerinden paylaşılır.
- **Lazy load**: route-level componentler `lazy(() => import('@features/...'))` ile yüklenir; pre-warm AI görünüm yüzeyi gibi yerlerde `useAiSurfaceMount` (`src/shared/hooks/useAiViewMount.ts`: `requestIdleCallback`, 300ms timeout, yoksa 120ms fallback) ile yapılır.

## 18. Sürüm ve Süreç

- Conventional Commit zorunludur. Commit mesajı `type(scope): description` formatında olur. `commitlint` (`.husky/commit-msg` hook) ile denetlenir. İzin verilen tipler: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `chore`, `ci`, `revert`.
- PR review checklist:
  1. `npm run format:check && npm run lint && npm run typecheck && npm test && npm run analyze:file-sizes && npm run analyze:css` hepsi yeşil.
  2. Mimari sınır ihlali yok (`@features/<x>/<private>` dışarıdan import edilmiyor, vb.).
  3. `console.*`, `any`, `as any`, `// eslint-disable` ESLint tarafından engellenir (bilinen istisnalar yoksa).
  4. Yeni IPC kanalı `shared/constants/ipcChannels.ts` + `shared/types/ipcContract.ts` + `shared/types/electronApi.ts` üçlüsünde tanımlı; preload + handler + renderer hook güncel.
  5. Coverage eşiği korunuyor.
  6. Dokümantasyon: yeni bir feature/servise dair barrel değiştiyse bu dosya güncellenir.
- Versiyon tutarlılığı (`npm run ci:check-version`): `package.json` sürümü ↔ push edilen `v*` release tag'ı ve her iki README'deki dinamik sürüm rozeti. Ayrı bir `app/version.ts` dosyası yoktur.
- **Release ve Tag Politikası**:
  - Her commit/yüklemede kesinlikle versiyon artırımı yapılmaz ve git tag (`git tag v*`) oluşturulmaz/push edilmez.
  - Normal commit'lerde sadece ilgili branch'e push yapılır (`git push origin master`), `--tags` kullanılmaz.
  - Yalnızca kullanıcı açıkça **"release oluştur" / "yeni sürüm yayınla"** dediğinde:
    1. `package.json` versiyonu güncellenir.
    2. Sürüm tutarlılığı kontrol edilir (`npm run ci:check-version`).
    3. `chore(release): bump version to X.Y.Z` commit'i atılır.
    4. `git tag -a vX.Y.Z -m "Release vX.Y.Z"` oluşturulur.
    5. Tag push edilerek GitHub Actions release akışı tetiklenir (`git push origin master && git push origin vX.Y.Z`).

## 19. Geliştirme Ortamı (VS Code)

Proje kökünde `.vscode/settings.json` ve `.vscode/extensions.json` dosyaları bulunur. Önerilen eklentiler:

- **ESLint** — flat config desteği ile, kaydetmede otomatik düzeltme
- **Prettier** — varsayılan formatör, Tailwind class sıralama dahil
- **Stylelint** — CSS denetimi
- **Tailwind CSS IntelliSense** — class tamamlama ve imzalı önizleme
- **ES7+ React snippets**
- **GitHub Actions**

`settings.json` ile formatOnSave, eslint --fix, stylelint fix, Tailwind CSS class regex ve dosya ilişkilendirmeleri otomatik olarak yapılandırılmıştır.

---

## Bilinen ve Kalıcı İstisnalar

| Konum                                                  | İstisna                                                                | Gerekçe                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------ | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/features/pdf/ui/components/PdfSearchBar.tsx:132`  | `jsx-a11y/no-autofocus` bastırması ve gerekçesini taşıyan kalıcı yorum | Arama çubuğu açılışta odaklanır; `autoFocus` kaldırılırsa odak kaybolur. Aynı dosyada `ContextMenu.tsx:84` ve `:92`'deki `react/no-array-index-key` bastırmaları da gerekçeli ve kalıcıdır (statik menü öğeleri).                                                                                    |
| `electron/features/automation/automationScripts/lib/*` | `try { … } catch (_) { }` veya boş catch                               | Tarayıcı otomasyonu sırasında `disconnect`, `removeEventListener`, selector sorgusu başarısızlıkları "expected" kabul edilir.                                                                                                                                                                        |
| `src/shared/lib/logger.ts`                             | `console.*` ve `any` kullanımı                                         | Logger uygulamasının kendisi — `console` ve `any` zorunlu. `electron/core/logger.ts` yalnızca bunu yeniden export eden 21 satırlık bir shim'dir ve istisna taşımaz.                                                                                                                                  |
| `scripts/**`                                           | `console.*` kullanımı                                                  | Build/development script'leri — üretim kodu değil.                                                                                                                                                                                                                                                   |
| `src/shared/lib/electronApi.ts` (`getElectronApi`)     | `console.warn` yoklama uyarısı                                         | Bu modül alt seviye bir yoklamadır; `logger.ts` bilerek sessiz inline bir Electron API kontrolü kullanır (`logger.ts` içindeki "avoids the console.warn side-effect in getElectronApi()" yorumu). Yoklamayı Logger'a bağlamak log-forwarding döngüsü/gürültüsü riski yaratır; tek uyarı bilinçlidir. |
| `electron/preload/typedIpcPreload.ts:37`               | `console.warn` (payload boyutu aşımı)                                  | Preload, `electron/core/logger`'ı import edemez (diskLogger preload'da olmayan `app` modülünü import eder); `src/shared/lib/logger` importu ise log-forwarding davranışını değiştirir. Service worker/preload bağlamında bırakılabilecek tek iz konsoldur.                                           |

> Bu tablo güncel tutulur. Bir istisna kaldırıldığında (dosya silinir, `any`
> kalıbı düzeltilir, yorum taşınır) satır buradan da silinmelidir; aksi halde
> "izin verilen" ama artık var olmayan bir muafiyet listelenmiş olur.

> **Tarihsel göç notu.** Bu tabloda bir zamanlar
> `src/features/pdf/ui/hooks/usePdfPlugins.ts` için "`@react-pdf-viewer`
> plugin factory'leri HER render'da koşulsuz çağrılmalıdır" istisnası vardı.
> PDF.js göçinin son fazında (Phase 8B) o dosya `@react-pdf-viewer` ile birlikte
> silindiği için istisna da kaldırıldı; §6'daki kural (mimari zorunluluğu
> koşullulaştırmak yerine kalıcı yorumla belgelemek) ise kendi örneğiyle duruyor.

Bu istisnalar dışındaki tüm ihlaller PR review'da geri çevrilir.
