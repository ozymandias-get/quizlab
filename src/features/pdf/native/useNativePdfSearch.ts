/**
 * The native search lifecycle: a keyword in, highlight rectangles out.
 *
 * ## The contract it satisfies
 *
 * The toolbar calls exactly two functions:
 *
 * ```
 * highlight(keyword)   → highlight every match on the rendered page
 * clearHighlights()    → drop the query and empty the overlay
 * ```
 *
 * `matchCount` is the number of matches the last run painted — the toolbar's
 * counter reads it. There is still no next/previous match, no current-match
 * marker and no auto page jump: the count exists to make a no-result search
 * visible, not to navigate it. `PdfSearchBar` renders the count.
 * This hook implements exactly that surface, so the search bar itself,
 * `usePdfSearchStore`, `Enter` and `Escape` need no renderer branch.
 *
 * ## Scope: the rendered page
 *
 * One page at a time — `ViewMode.SinglePage` parity with what the viewer did —
 * and the keyword is kept, so the next page's text layer is highlighted as soon as
 * it renders. There is deliberately no whole-document index: it would need every
 * page's text extracted in the background to
 * produce nothing the single-page viewer can show.
 *
 * ## Synchronous, and that is the point
 *
 * Matching and measuring both read the DOM that is already there, in one pass — exactly
 * as the plugin's own `highlightAll` does inside a render effect. So there is no
 * in-flight request to cancel and no generation counter: the effect's dependency list
 * *is* the invalidation, and it lists everything that can make a previous rectangle
 * wrong.
 *
 * | dependency        | what it invalidates                                                       |
 * | ----------------- | ------------------------------------------------------------------------- |
 * | `documentKey`     | a reload or a different file: different text, same page number            |
 * | `currentPage`     | a different page's runs                                                    |
 * | `scale`           | every run is rebuilt at the new scale, so every rectangle is stale          |
 * | `textLayerReady`  | a new generation of runs exists (page change, zoom, reload, first render)   |
 * | `keyword`         | a new query                                                               |
 * | `enabled`         | the flag was switched off                                                  |
 *
 * The zoom case deserves the detail, because it is the one that could have been wrong:
 * the text-layer effect is declared *before* this one in the controller, so on a scale
 * change React runs its cleanup first, and that cleanup empties the text-layer container
 * synchronously. By the time this effect runs there are therefore no runs to match, the
 * overlay is emptied, and the rectangles are re-measured when `textLayerReady` flips back
 * to true against the new scale. Stale geometry is removed before the new one exists,
 * never after — the same ordering `useNativePdfRender` and `useNativePdfTextLayer`
 * already rely on.
 *
 * ## A failed search is not a failed page
 *
 * `searchError` exists for the same reason `textLayerError` does and is deliberately not
 * rendered as an error shell: the canvas is painted and the text layer is mounted, so a
 * search that cannot measure leaves a readable page with no results. The error is
 * observable, and the overlay is emptied rather than left showing rectangles from a
 * query that has since failed.
 *
 * ## Reduced motion
 *
 * `window.matchMedia('(prefers-reduced-motion: reduce)')` is read once per search run
 * rather than cached in a module-level variable. A search run measures it a handful
 * of times per query, so a module-level cache would buy nothing and would be a
 * stale-read hazard: the user can change the setting between two queries, and a
 * cached answer would silently keep the old one. The reader itself now lives in
 * `nativePdfReducedMotion.ts`, shared with the page transition rather than copied.
 */
import { type RefObject, useCallback, useEffect, useState } from 'react'

import { toNativePdfErrorMessage } from './nativePdfErrors'
import { prefersReducedMotion } from './nativePdfReducedMotion'
import {
  findNativePdfSearchHighlights,
  findNativeSearchPageBox,
  findNativeSearchTextLayer,
  type NativePdfSearchOptions,
  renderNativePdfSearchHighlights
} from './nativePdfSearch'

/** The whole search surface the toolbar drives. */
export interface NativePdfSearchHandle {
  /** Highlight every match of `keyword` on the rendered page. */
  highlight: (keyword: string, options?: NativePdfSearchOptions) => void
  /** Drop the query and empty the overlay. */
  clearHighlights: () => void
  /**
   * Number of matches painted on the rendered page. `0` when there is no query,
   * no match, or the layer is not ready. The toolbar's counter reads this.
   */
  matchCount: number
  /**
   * Message for a genuine search failure. `null` while searching and on teardown.
   *
   * Not rendered, on purpose — see the module note. A failed search is a degraded page,
   * not a broken one.
   */
  searchError: string | null
}

/**
 * Everything the search reads off the page it is measuring.
 *
 * `prefersReducedMotion` is deliberately not one of them: it is read inside the
 * effect, per search run, and it is shared with the page transition through
 * `nativePdfReducedMotion.ts`, which explains why it is read fresh every time
 * instead of being cached at module scope. See the module note.
 */
interface UseNativePdfSearchOptions {
  /** The feature flag. `false` keeps the overlay empty and the keyword unmeasured. */
  enabled: boolean
  /** The page's search-highlight layer; it exists only while the native viewer renders. */
  searchLayerRef: RefObject<HTMLElement | null>
  /**
   * Document identity — `(pdfUrl, reloadKey)`. A reload supersedes every rectangle even
   * though the page number is unchanged.
   */
  documentKey: string
  /** 1-based. */
  currentPage: number
  /** The viewport scale the runs were rendered at. */
  scale: number
  /**
   * True once the current page's text layer has finished rendering.
   *
   * This is the search's trigger, and it is what makes a recompute mean something: the
   * runs it matches are the runs on screen right now.
   */
  textLayerReady: boolean
}

export function useNativePdfSearch({
  enabled: isEnabled,
  searchLayerRef,
  documentKey,
  currentPage,
  scale,
  textLayerReady: isTextLayerReady
}: UseNativePdfSearchOptions): NativePdfSearchHandle {
  const [keyword, setKeyword] = useState('')
  const [isCaseSensitive, setIsCaseSensitive] = useState(false)
  const [isWholeWord, setIsWholeWord] = useState(false)
  const [matchCount, setMatchCount] = useState(0)
  const [searchError, setSearchError] = useState<string | null>(null)

  // Identity-only setters, so the toolbar's `useCallback`s over them stay stable and
  // `PdfToolbar` does not re-render on every zoom frame.
  const highlight = useCallback((nextKeyword: string, options?: NativePdfSearchOptions) => {
    setKeyword(nextKeyword)
    if (!options) return
    setIsCaseSensitive(options.caseSensitive === true)
    setIsWholeWord(options.wholeWord === true)
  }, [])
  const clearHighlights = useCallback(() => setKeyword(''), [])

  useEffect(() => {
    const layer = searchLayerRef.current
    if (!layer) return

    // The exits through `clearSearchOverlay` empty the overlay and clear the
    // error; they differ only in the count. A disabled viewer or an empty query
    // has no search to report, so the count resets. A page/zoom rebuild is
    // re-measuring the current query, so its last count stays instead of flashing
    // "0/0" and a red input. The missing-page-box exit further below is the one
    // exception: it empties the overlay but deliberately leaves both the error
    // and the count untouched, because nothing was measured there. This is also
    // the path every geometry invalidation takes.
    const clearSearchOverlay = (shouldResetMatchCount: boolean) => {
      layer.replaceChildren()
      setSearchError(null)
      if (shouldResetMatchCount) setMatchCount(0)
    }
    if (!isEnabled || !keyword.trim()) {
      clearSearchOverlay(true)
      return
    }
    if (!isTextLayerReady) {
      clearSearchOverlay(false)
      return
    }

    const pageBox = findNativeSearchPageBox(layer)
    const textLayer = findNativeSearchTextLayer(layer)
    if (!pageBox || !textLayer) {
      // Unlike the exits above, this one empties the overlay only: the published
      // error and match count are intentionally left as they are.
      layer.replaceChildren()
      return
    }

    try {
      const { matches, highlights } = findNativePdfSearchHighlights({
        keyword,
        pageNumber: currentPage,
        pageBox,
        textLayer,
        caseSensitive: isCaseSensitive,
        wholeWord: isWholeWord
      })
      renderNativePdfSearchHighlights(layer, highlights, {
        keyword,
        reducedMotion: prefersReducedMotion()
      })
      setSearchError(null)
      setMatchCount(matches.length)
    } catch (error) {
      // Measured against a DOM that is being rebuilt, or a Range the host cannot create.
      // The page stays readable; the search goes quiet rather than showing rectangles
      // from a query that no longer resolved.
      layer.replaceChildren()
      setMatchCount(0)
      setSearchError(toNativePdfErrorMessage(error))
    }
    // `documentKey` and `scale` are not read here on purpose: they are the two inputs
    // that invalidate geometry without changing the layer's DOM identity, and a zoom has
    // to empty the overlay immediately rather than wait for the next keyword.
  }, [
    isEnabled,
    searchLayerRef,
    documentKey,
    currentPage,
    scale,
    isTextLayerReady,
    keyword,
    isCaseSensitive,
    isWholeWord
  ])

  return { highlight, clearHighlights, matchCount, searchError }
}
