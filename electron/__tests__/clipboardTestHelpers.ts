/** The read-side clipboard item shape the adapter consumes. */
export interface ClipboardItemLike {
  types: string[]
  getType: (type: string) => Promise<Blob>
}

/** A clipboard item exposing the flavours a read resolves with. */
export function fakeItem(types: string[], values: Record<string, string>): ClipboardItemLike {
  return {
    types,
    getType: (type: string) => Promise.resolve(new Blob([values[type]], { type }))
  }
}
