import PdfViewerDocument from '@features/pdf/ui/components/PdfViewerDocument'
import type { PdfViewerDocumentProps } from '@features/pdf/hooks/usePdfViewerState'
import { TooltipProvider } from '@shared/ui/components/primitives'

import { render } from '@testing-library/react'
import { vi } from 'vitest'

interface RenderPdfViewerDocumentOptions {
  startScreenshot?: PdfViewerDocumentProps['startScreenshot']
  onFullPageCapture?: PdfViewerDocumentProps['onFullPageCapture']
  /** Wrap in TooltipProvider (default). Suites whose toolbar is mocked pass false. */
  tooltip?: boolean
}

const pdfFile = {
  path: 'book.pdf',
  name: 'book.pdf',
  size: 1000,
  lastModified: 0,
  streamUrl: 'local-pdf://book'
}

/** Renders the native viewer document shell with inert callbacks unless given. */
export function renderPdfViewerDocument(options: RenderPdfViewerDocumentOptions = {}) {
  const props: PdfViewerDocumentProps = {
    pdfFile,
    pdfUrl: 'local-pdf://book',
    t: (key: string) => key,
    isInteractionBlocked: false,
    startScreenshot: options.startScreenshot ?? vi.fn(),
    onFullPageCapture: options.onFullPageCapture ?? vi.fn()
  }
  const tree = <PdfViewerDocument {...props} />
  return render(options.tooltip === false ? tree : <TooltipProvider>{tree}</TooltipProvider>)
}
