import { useToastList } from '@app/providers'

import { AnimatePresence, motion } from 'motion/react'
import { memo } from 'react'
import { createPortal } from 'react-dom'

import ToastItem from './ToastItem'

const ToastContainer = memo(function ToastContainer() {
  const { toasts, removeToast } = useToastList()

  const container = typeof document !== 'undefined' ? document.body : null

  if (!container) return null

  const errorToasts = toasts.filter((toast) => toast.type === 'error')
  const otherToasts = toasts.filter((toast) => toast.type !== 'error')

  /**
   * Deck layout: the newest card sits in front and older cards peek out from
   * behind, scaled and lifted slightly. Only three are kept on screen, so a
   * burst of warnings can never cover half of the workspace.
   *
   * A background card is clipped to the 8px strip it lifts above the front
   * card. Without the clip the grid cell is as tall as the tallest card in the
   * deck, so a long background toast painted its body — and its action button
   * — below a shorter front card, looking like a second toast that could not
   * be clicked.
   */
  const renderStack = (list: typeof toasts) => (
    <div className="grid w-full">
      <AnimatePresence mode="popLayout">
        {list.slice(-3).map((toast, index, visible) => {
          const depth = visible.length - 1 - index
          return (
            <motion.div
              key={toast.id}
              layout
              initial={{ opacity: 0, y: -10, scale: 0.96 }}
              animate={{
                opacity: depth === 0 ? 1 : 0.85 - depth * 0.12,
                y: depth * -8,
                scale: 1 - depth * 0.04,
                // The peek is 8px tall; animating it keeps a card from
                // snapping shut when a newer toast takes the front, and from
                // popping open when the front one goes away.
                height: depth === 0 ? 'auto' : 8
              }}
              exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.15 } }}
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              style={{
                gridArea: '1 / 1',
                zIndex: 30 - depth,
                transformOrigin: 'top center',
                pointerEvents: depth === 0 ? 'auto' : 'none',
                // Only the peek is clipped: the front card keeps its own
                // shadow, which an overflow clip on its wrapper would cut.
                overflow: depth === 0 ? undefined : 'hidden'
              }}
            >
              <ToastItem toast={toast} onRemove={removeToast} paused={depth > 0} />
            </motion.div>
          )
        })}
      </AnimatePresence>
    </div>
  )

  return createPortal(
    // Errors live in their own assertive region: sharing the polite status
    // region meant a critical failure waited behind informational messages.
    <div
      id="toast-root"
      className="z-toast pointer-events-none fixed top-4 left-1/2 flex w-[calc(100vw-2rem)] max-w-[420px] -translate-x-1/2 flex-col items-center"
    >
      <div
        className="flex w-full flex-col items-center"
        aria-live="assertive"
        role="alert"
        data-testid="toast-region-error"
      >
        {renderStack(errorToasts)}
      </div>

      <div
        className="flex w-full flex-col items-center"
        aria-live="polite"
        role="status"
        data-testid="toast-region-polite"
      >
        {renderStack(otherToasts)}
      </div>
    </div>,
    container
  )
})

export default ToastContainer
