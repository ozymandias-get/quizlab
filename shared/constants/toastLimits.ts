/**
 * How many toasts the stack may hold at once.
 *
 * The renderer toast store caps the visible stack at this many entries. The
 * native toast overlay only mirrors that store, so its contract rejects a
 * snapshot with more rows than the store could ever hold.
 */
export const MAX_TOASTS = 3
