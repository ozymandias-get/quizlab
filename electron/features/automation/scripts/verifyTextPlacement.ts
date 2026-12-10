/**
 * Metin yerleştirme doğrulaması (paylaşılan script parçası).
 *
 * Yerleştirmeden önce alanın okunabilir içeriği yakalanır; yerleştirme sonrası
 * TAM (normalize edilmiş) içerik karşılaştırılır. Amaç:
 *
 *   - "baş/son 40 karakterden biri göründü" yanlış pozitifini ortadan
 *     kaldırmak: içerik ya tamamen oradadır ya da doğrulama başarısızdır
 *     (`verified`),
 *   - kısmi yerleştirmeyi (ör. yalnızca ilk/son parça) başarı saymamak
 *     (`partial`) — yeniden yazım mükerrer içerik üretir, otomatik deneme
 *     yapılmaz,
 *   - metnin zaten alanda bulunduğu durumu (`ambiguous`) başarıdan ayırmak:
 *     gözlenen değişiklik yoksa yapıştırmanın etkisi kanıtlanamaz,
 *   - hiçbir değişiklik yokken (`unchanged`) yazım fallback'ine izin vermek
 *     (tek güvenli tamamlayıcı: alan değişmediyse içerik eklenmemiş demektir).
 *
 * Editörler (ProseMirror/Lexical) içeriği kendi blok modeline göre okur:
 *   - contenteditable içerikte `textContent` blok ayırıcılarını kaybedebilir;
 *     `innerText` satır sonlarını korur → iki okuma varyantı da denenir
 *     (innerText yoksa tek varyant kalır).
 *   - blok sınırındaki çift satır sonu tek satır sonuna dönüşebilir, görünmez
 *     karakterler eklenebilir → karşılaştırma `normalizeForCompare` ile
 *     yapılır (baseHelpers).
 *
 * `APPEND_TEXT_MODE` preamble'da tanımlıdır; append sözleşmesi önceki içeriğin
 * korunmasını şart koşar, replace sözleşmesi eski içeriğin kaybolmasını.
 */
export function buildTextVerificationScript(): string {
  return `
        const readFieldTextVariants = (element) => {
            const isCE = element.isContentEditable || element.getAttribute('contenteditable') === 'true';
            if (!isCE) return [String(element.value || '')];
            const variants = [element.textContent || ''];
            try {
                if (typeof element.innerText === 'string' && element.innerText !== variants[0]) {
                    variants.push(element.innerText);
                }
            } catch (_) {}
            return variants;
        };

        // Tam beklenen içerik: append'te önceki taslak + tek boşluk ayracı +
        // yeni metin, replace'te yalnızca yeni metin. Girdiler normalize
        // edildiğinden ayraç tek boşluktur.
        const expectedFullContent = (before, expected, appendMode) => {
            if (!appendMode) return expected;
            if (!before) return expected;
            if (!expected) return before;
            return before + ' ' + expected;
        };

        const classifyPlacement = (actual, before, expectedNormalized, appendMode) => {
            const delta = actual.length - before.length;
            if (!expectedNormalized) {
                return { applied: false, state: 'unchanged', delta: delta };
            }
            // Substring varlığı yeterli değildir: fazladan ya da yinelenen
            // içerik de "içeriyor" altında verified sayılırdı. Tam içerik
            // birebir eşit olmalıdır. Replace'te aynı metnin yeniden
            // gönderimi değişmemiş olsa da hedef durum sayılır (eşitlik);
            // append'te eşitlik, beklenen boş olmadığından değişimi de
            // gerektirir. Beklenen, taslağın yalnızca bir parçasıysa
            // hedef durum sağlanmamış sayılır ve kısmi kabul edilmez.
            if (actual === expectedFullContent(before, expectedNormalized, appendMode)) {
                return { applied: true, state: 'verified', delta: delta };
            }
            if (actual === before) {
                // Hiç değişiklik yok; beklenen metin zaten taslağın
                // içindeyse eklemenin etkisi kanıtlanamaz (ambiguous).
                if (appendMode && before.includes(expectedNormalized)) {
                    return { applied: false, state: 'ambiguous', delta: delta };
                }
                return { applied: false, state: 'unchanged', delta: delta };
            }
            return { applied: false, state: 'partial', delta: delta };
        };

        const placementStateRank = { unchanged: 0, ambiguous: 1, partial: 2, verified: 3 };

        /**
         * Editörün meşru biçim normalizasyonlarını tolere eden TAM içerik
         * kontrolü.
         *
         * İki geçişlidir ve İKİNCİSİ YALNIZCA KABUL YÖNÜNDE çalışır:
         *   1. Sıkı karşılaştırma (zero-width temizlenmiş, NFC, boşluk
         *      sadeleştirilmiş) — asıl sözleşme.
         *   2. Katlanmış karşılaştırma — editör akıllı tırnak/üç nokta/tire
         *      dönüşümü yaptıysa aynı metni "kabul eder".
         *
         * Kısmi metin HİÇBİR geçişte kabul edilmez: beklenen içeriğin TAMAMI
         * alanı birebir doldurmalıdır; fazladan ya da yinelenen içerik de
         * kabul edilmez. Doğrulama başarısız olduğunda otomatik gönderim
         * yapılmaz (yalnızca güvenli tamamlayıcı olan yazım fallback'i
         * devreye girebilir).
         */

        const verifyTextPlacement = (element, expected, beforeVariants) => {
            const expectedNormalized = normalizeForCompare(expected);
            if (!expectedNormalized) {
                return { applied: false, state: 'unchanged', delta: 0 };
            }
            const actualVariants = readFieldTextVariants(element).map(normalizeForCompare);
            let result = { applied: false, state: 'unchanged', delta: 0 };
            for (let i = 0; i < actualVariants.length; i++) {
                const before = normalizeForCompare((beforeVariants && beforeVariants[i]) || '');
                const placement = classifyPlacement(actualVariants[i], before, expectedNormalized, APPEND_TEXT_MODE);
                const relaxed = placement.applied
                    ? placement
                    : relaxedPlacement(placement, actualVariants[i], before, expectedNormalized, APPEND_TEXT_MODE);
                if (relaxed.applied) return relaxed;
                if (placementStateRank[placement.state] > placementStateRank[result.state]) {
                    result = placement;
                }
            }
            return result;
        };

        /**
         * Sıkı geçiş "doğrulandı" diyemediyse, biçim katlaması üzerinden ikinci
         * bir TAM içerik denemesi yapılır. Katlanmış içerik de eksikse sıkı
         * sonuç olduğu gibi döner — gevşetme asla "kısmi metni kabul" anlamına
         * gelmez.
         */
        const relaxedPlacement = (strict, actual, before, expectedNormalized, appendMode) => {
            if (strict.applied) return strict;
            const delta = actual.length - before.length;
            const foldedActual = normalizeForEditorFold(actual);
            const foldedBefore = normalizeForEditorFold(before);
            const foldedExpected = normalizeForEditorFold(expectedNormalized);
            if (!foldedExpected) return strict;
            // Katlama da tam içerik eşitliği ister: append'te eski taslak
            // eksiksiz korunmalı ve yeni içerik tam bir kez eklenmeli;
            // replace'te eski içerik kalıntı bırakmadan gitmelidir (tam
            // eşitlik bu koşulu kapsar). Replace'te aynı metnin yeniden
            // gönderimi değişmemiş olsa da hedef durum sayılır.
            const expectedFull = expectedFullContent(foldedBefore, foldedExpected, appendMode);
            if (foldedActual === expectedFull) {
                return { applied: true, state: 'verified', delta: delta };
            }
            return strict;
        };

        const verifyTextPlacementWithRetries = async (element, expected, beforeVariants) => {
            let placement = verifyTextPlacement(element, expected, beforeVariants);
            // Yalnızca alan HİÇ değişmediyse kısa bir pencere taranır: geç
            // (asenkron) DOM güncellemeleri burada yakalanır. Bu sırada
            // alana içerik eklenmez.
            //
            // Pencere kademeli olarak genişler (50 → 120 → 250 ms). React/Vue
            // state güncellemesi, Quill normalizasyonu ya da bir debounce
            // 100 ms'yi aşabiliyor; önceki sabit 2×50 ms penceresi bu
            // yüzden doğru bir metni "eklenmemiş" sayıp dakikalarca süren
            // karakter karakter yazımına yol açıyordu.
            const UNCHANGED_RETRY_DELAYS = [50, 120, 250];
            for (let attempt = 0; attempt < UNCHANGED_RETRY_DELAYS.length && !placement.applied && placement.state === 'unchanged'; attempt++) {
                await wait(UNCHANGED_RETRY_DELAYS[attempt]);
                placement = verifyTextPlacement(element, expected, beforeVariants);
            }
            if (!placement.applied && placement.state === 'partial') {
                // Kısmi yerleştirmede editörün son durumu gecikebilir; yalnızca
                // TEK teyit okuması yapılır (yeniden yazma/ekleme yok).
                await wait(80);
                const confirmed = verifyTextPlacement(element, expected, beforeVariants);
                if (confirmed.applied) {
                    placement = confirmed;
                }
            }
            return placement;
        };
  `
}
