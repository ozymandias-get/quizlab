/**
 * Tests for useSharedDragDrop — handles external PDF file drop.
 * Critical for the "drop a PDF into the window to open it" flow.
 */
import { useSharedDragDrop } from '@shared/hooks/useSharedDragDrop'

import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@shared/lib/logger', () => ({
  Logger: {
    warn: vi.fn(),
    error: vi.fn()
  }
}))

function makeDragEvent(overrides: Partial<any> = {}): any {
  return {
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    dataTransfer: {
      types: [] as string[],
      files: [] as File[],
      dropEffect: ''
    },
    ...overrides
  }
}

/** A drag carrying files — the only shape the drag handlers treat as a drop. */
function fileDrag(files: File[] = []): any {
  return makeDragEvent({ dataTransfer: { types: ['Files'], files, dropEffect: '' } })
}

/** A drag carrying text — never a drop, whatever the handler does with it. */
function textDrag(): any {
  return makeDragEvent({ dataTransfer: { types: ['text'], files: [], dropEffect: '' } })
}

function makeFile(name: string, path?: string): File {
  const file = new File(['content'], name, { type: 'application/pdf' })
  ;(file as any).path = path
  return file
}

/** Renders the hook with a fresh drop callback unless the test supplies one to assert on. */
function renderDragDrop(onFileReceived: (file: File) => void = vi.fn()) {
  const { result } = renderHook(() => useSharedDragDrop(onFileReceived))
  return { result, onFileReceived }
}

describe('useSharedDragDrop', () => {
  describe('when a drag enters', () => {
    it('sets isDragOver=true when files are being dragged', () => {
      const { result } = renderDragDrop()
      act(() => {
        result.current.dragHandlers.onDragEnter(fileDrag())
      })
      expect(result.current.isDragOver).toBe(true)
    })

    it('does not set isDragOver=true for non-file drags', () => {
      const { result } = renderDragDrop()
      act(() => {
        result.current.dragHandlers.onDragEnter(textDrag())
      })
      expect(result.current.isDragOver).toBe(false)
    })

    it('prevents the default action and stops propagation', () => {
      const { result } = renderDragDrop()
      const event = fileDrag()
      act(() => {
        result.current.dragHandlers.onDragEnter(event)
      })
      expect(event.preventDefault).toHaveBeenCalled()
      expect(event.stopPropagation).toHaveBeenCalled()
    })
  })

  describe('when dragging over the drop zone', () => {
    it('sets dropEffect to "copy" when files are being dragged', () => {
      const { result } = renderDragDrop()
      const event = fileDrag()
      act(() => {
        result.current.dragHandlers.onDragOver(event)
      })
      expect(event.dataTransfer.dropEffect).toBe('copy')
    })

    it('does not change dropEffect for non-file drags', () => {
      const { result } = renderDragDrop()
      const event = textDrag()
      act(() => {
        result.current.dragHandlers.onDragOver(event)
      })
      expect(event.dataTransfer.dropEffect).toBe('')
    })
  })

  describe('when a drag leaves', () => {
    it('clears isDragOver when counter reaches 0', () => {
      const { result } = renderDragDrop()
      act(() => {
        result.current.dragHandlers.onDragEnter(fileDrag())
      })
      expect(result.current.isDragOver).toBe(true)

      act(() => {
        result.current.dragHandlers.onDragLeave(makeDragEvent())
      })
      expect(result.current.isDragOver).toBe(false)
    })

    it('keeps isDragOver=true when there are unpaired enters', () => {
      const { result } = renderDragDrop()
      act(() => {
        result.current.dragHandlers.onDragEnter(fileDrag())
        result.current.dragHandlers.onDragEnter(fileDrag())
      })
      act(() => {
        result.current.dragHandlers.onDragLeave(makeDragEvent())
      })
      expect(result.current.isDragOver).toBe(true)
    })
  })
  describe('on drop', () => {
    it('forwards the dropped PDF file to onFileReceived', () => {
      const { result, onFileReceived } = renderDragDrop()
      const file = makeFile('test.pdf', '/path/to/test.pdf')
      act(() => {
        result.current.dragHandlers.onDrop(fileDrag([file]))
      })
      expect(onFileReceived).toHaveBeenCalledWith(file)
    })

    it('forwards a PDF without the removed non-standard File.path', () => {
      // Electron 32 removed `File.path`; the path is resolved by the platform
      // boundary, so this hook must not drop the file just because it is absent.
      const { result, onFileReceived } = renderDragDrop()
      const file = makeFile('no-path.pdf')

      act(() => {
        result.current.dragHandlers.onDrop(fileDrag([file]))
      })

      expect(onFileReceived).toHaveBeenCalledWith(file)
    })

    it('clears isDragOver on drop', () => {
      const { result } = renderDragDrop()
      const file = makeFile('test.pdf', '/path/to/test.pdf')
      act(() => {
        result.current.dragHandlers.onDragEnter(fileDrag())
      })
      expect(result.current.isDragOver).toBe(true)

      act(() => {
        result.current.dragHandlers.onDrop(fileDrag([file]))
      })
      expect(result.current.isDragOver).toBe(false)
    })

    it.each([
      ['a non-PDF file', 'test.txt', '/path/to/test.txt'],
      ['an empty file list', null, null]
    ])('does not pass %s to onFileReceived', (_label, name, path) => {
      const { result, onFileReceived } = renderDragDrop()
      const files = name === null ? [] : [makeFile(name, path as string)]
      act(() => {
        result.current.dragHandlers.onDrop(fileDrag(files))
      })
      expect(onFileReceived).not.toHaveBeenCalled()
    })

    it('is case-insensitive about file extension', () => {
      const { result, onFileReceived } = renderDragDrop()
      const file = makeFile('TEST.PDF', '/path/to/TEST.PDF')
      act(() => {
        result.current.dragHandlers.onDrop(fileDrag([file]))
      })
      expect(onFileReceived).toHaveBeenCalledWith(file)
    })

    it('picks the first PDF when multiple files are dropped', () => {
      const { result, onFileReceived } = renderDragDrop()
      const file1 = makeFile('first.pdf', '/path/first.pdf')
      const file2 = makeFile('second.pdf', '/path/second.pdf')
      act(() => {
        result.current.dragHandlers.onDrop(fileDrag([file1, file2]))
      })
      expect(onFileReceived).toHaveBeenCalledWith(file1)
    })
  })
})
