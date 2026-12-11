/**
 * Public shared hooks, imported as `@shared/hooks`.
 *
 * Intentionally partial, like `shared/types/index.ts`: `useClipboard`,
 * `useGridDragReorder` and `useSharedDragDrop` (plus the `ConfirmDialogProps`
 * / `GridDragReorderState` types) are imported directly from their files, as
 * are the internal `localStorageUtils` and the `aiContent/` subsystem.
 * Adding the direct-imported names here would make them unused re-exports
 * as far as knip is concerned, so the split stands.
 */
export { useAiSurfaceMount } from './useAiViewMount'
export { useConfirmDialog } from './useConfirmDialog'
export { useContextMenuPosition } from './useContextMenuPosition'
export { useDebouncedValue } from './useDebouncedValue'
export {
  trapTabFocusInContainer,
  useDialogBehavior,
  useIsAnyAiViewOccluded,
  useIsAnyDialogOpen,
  useIsAnyPdfViewOccluded,
  useNativeViewOcclusion
} from './useDialogBehavior'
export { useLocalStorage, useLocalStorageBoolean, useLocalStorageString } from './useLocalStorage'
export { usePanelResize } from './usePanelResize'
export { useTabOverflowMenu } from './useTabOverflowMenu'
export { TAB_DRAG_ID_ATTR, useTabStripReorder } from './useTabStripReorder'
export { useTabStripRoving } from './useTabStripRoving'
