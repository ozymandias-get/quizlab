import { useEffect, useState } from 'react'

export function useAiSurfaceMount() {
  const [isAiSurfaceMounted, setIsAiSurfaceMounted] = useState<boolean>(false)

  useEffect(() => {
    let isCancelled = false
    const browserWindow = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number
      cancelIdleCallback?: (handle: number) => void
    }

    const mountSurface = () => {
      if (!isCancelled) setIsAiSurfaceMounted(true)
    }

    if (browserWindow.requestIdleCallback) {
      const idleId = browserWindow.requestIdleCallback(mountSurface, { timeout: 300 })
      return () => {
        isCancelled = true
        browserWindow.cancelIdleCallback?.(idleId)
      }
    }

    const timeoutId = globalThis.setTimeout(mountSurface, 120)
    return () => {
      isCancelled = true
      globalThis.clearTimeout(timeoutId)
    }
  }, [])

  return isAiSurfaceMounted
}
