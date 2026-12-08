import { describe, expect, it } from 'vitest'

import { pdfDocumentId } from '@shared/lib/pdfDocumentIdentity'

describe('pdfDocumentId', () => {
  it('returns null for a missing file when no fallback is given', () => {
    expect(pdfDocumentId(null)).toBeNull()
    expect(pdfDocumentId(undefined)).toBeNull()
  })

  it('returns the fallback for a missing file when one is given', () => {
    expect(pdfDocumentId(null, 'unknown-doc')).toBe('unknown-doc')
    expect(pdfDocumentId(undefined, 'unknown-doc')).toBe('unknown-doc')
  })

  it('joins the four identity fields in order', () => {
    expect(
      pdfDocumentId({ path: '/a/b.pdf', streamUrl: 'local-pdf://x', name: 'b.pdf', size: 42 })
    ).toBe('/a/b.pdf::local-pdf://x::b.pdf::42')
  })

  it('treats missing fields as empty, including a zero size', () => {
    expect(pdfDocumentId({ path: '/a.pdf' })).toBe('/a.pdf::::::')
    expect(pdfDocumentId({ size: 0 })).toBe('::::::0')
  })

  it('keeps the joined empty identity when no fallback is given', () => {
    expect(pdfDocumentId({})).toBe('::::::')
    expect(pdfDocumentId({ path: ' ', name: '  ' })).toBe(' ::::  ::')
  })

  it('returns the fallback when every field is empty or whitespace', () => {
    expect(pdfDocumentId({}, 'unknown-doc')).toBe('unknown-doc')
    expect(pdfDocumentId({ path: ' ', name: '  ' }, 'unknown-doc')).toBe('unknown-doc')
    expect(pdfDocumentId({ path: ':', streamUrl: ':' }, 'unknown-doc')).toBe('unknown-doc')
  })

  it('still joins when any field carries real content', () => {
    expect(pdfDocumentId({ path: ' ', name: 'b.pdf' }, 'unknown-doc')).toBe(' ::::b.pdf::')
  })
})
