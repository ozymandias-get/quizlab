import fs from 'fs'

const PDF_STREAM_HEADERS = {
  'Content-Type': 'application/pdf',
  'Cache-Control': 'private, max-age=0, must-revalidate',
  'X-Content-Type-Options': 'nosniff',
  'Accept-Ranges': 'bytes'
} as const

const READ_BUFFER_BYTES = 1024 * 1024

export function parseByteRange(
  rangeHeader: string,
  totalSize: number
): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
  if (!match) {
    return null
  }

  // Suffix form "bytes=-N": the final N bytes of the representation.
  // Per RFC 7233, a suffix longer than the representation selects the whole
  // file; only "bytes=-0" is unsatisfiable.
  if (match[1] === '' && match[2] !== '') {
    const suffixLength = Number.parseInt(match[2], 10)
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      return null
    }
    // An empty representation has no bytes, so no range can be satisfied
    // (RFC 9110 §14.1.1) — report 416 instead of streaming start=0,end=-1.
    if (totalSize === 0) {
      return null
    }
    if (suffixLength >= totalSize) {
      return { start: 0, end: totalSize - 1 }
    }
    return { start: totalSize - suffixLength, end: totalSize - 1 }
  }

  if (match[1] === '') {
    return null
  }

  const start = Number.parseInt(match[1], 10)
  const end = match[2] ? Number.parseInt(match[2], 10) : totalSize - 1

  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start) {
    return null
  }

  if (start >= totalSize) {
    return null
  }

  return { start, end: Math.min(end, totalSize - 1) }
}

export function createPdfResponseHeaders(stats: fs.Stats): Record<string, string> {
  return {
    ...PDF_STREAM_HEADERS,
    // The change time catches an in-place rewrite that preserved the size and
    // the modification time (some sync clients restore mtime). Without it a
    // changed PDF could keep the old ETag and be answered with 304.
    ETag: `W/"${stats.size}-${stats.mtimeMs}-${stats.ctimeMs}"`
  }
}

function fileStreamToWebStream(fileStream: fs.ReadStream): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      fileStream.on('data', (chunk) => {
        const buf = chunk as Buffer
        controller.enqueue(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength))
        if (controller.desiredSize !== null && controller.desiredSize <= 0) {
          fileStream.pause()
        }
      })
      fileStream.on('end', () => controller.close())
      fileStream.on('error', (err) => controller.error(err))
    },
    pull() {
      fileStream.resume()
    },
    cancel() {
      fileStream.destroy()
    }
  })
}

/**
 * Close a raw descriptor, best-effort.
 *
 * Shared with the protocol handler, which opens the descriptor before it knows
 * whether the request will be streamed, served as 304 or refused: every path
 * that does not hand the descriptor to `createPdfStreamResponse` has to close it
 * itself, and a failed close has nothing left to report.
 */
export function closeFileDescriptor(fd: number | undefined): Promise<void> {
  if (fd === undefined) return Promise.resolve()
  return new Promise((resolve) => {
    fs.close(fd, () => resolve())
  })
}

export async function createPdfStreamResponse(
  filePath: string,
  stats: fs.Stats,
  rangeHeader: string | null,
  baseHeaders?: Record<string, string>,
  /**
   * The already-open descriptor whose metadata produced `stats`.
   *
   * Streaming from a raw fd (not a FileHandle) removes the stat/open race
   * without leaving a FileHandle whose GC finalizer closes the same fd again
   * after the stream already closed it (`EBADF`).
   */
  fileDescriptor?: number
): Promise<Response> {
  const headers = baseHeaders ? { ...baseHeaders } : createPdfResponseHeaders(stats)
  const fd = fileDescriptor

  if (rangeHeader) {
    const range = parseByteRange(rangeHeader, stats.size)
    if (!range) {
      await closeFileDescriptor(fd)
      headers['Content-Range'] = `bytes */${stats.size}`
      return new Response(null, {
        status: 416,
        headers
      })
    }

    const { start, end } = range
    const chunkSize = end - start + 1
    let fileStream: fs.ReadStream
    try {
      fileStream = fs.createReadStream(filePath, {
        start,
        end,
        highWaterMark: READ_BUFFER_BYTES,
        ...(fd === undefined ? {} : { fd })
      })
    } catch (error) {
      await closeFileDescriptor(fd)
      throw error
    }

    headers['Content-Range'] = `bytes ${start}-${end}/${stats.size}`
    headers['Content-Length'] = String(chunkSize)

    return new Response(fileStreamToWebStream(fileStream), {
      status: 206,
      headers
    })
  }

  let fileStream: fs.ReadStream
  try {
    fileStream = fs.createReadStream(filePath, {
      highWaterMark: READ_BUFFER_BYTES,
      ...(fd === undefined ? {} : { fd })
    })
  } catch (error) {
    await closeFileDescriptor(fd)
    throw error
  }
  headers['Content-Length'] = String(stats.size)

  return new Response(fileStreamToWebStream(fileStream), {
    status: 200,
    headers
  })
}
