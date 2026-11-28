/** Why the bundled extension could not be prepared. */
export type ExtensionInstallFailure = 'not_found' | 'invalid_manifest' | 'copy_failed'

/** A failure to prepare the bundled extension, carrying its cause as a code. */
export class ExtensionInstallError extends Error {
  readonly failure: ExtensionInstallFailure

  constructor(failure: ExtensionInstallFailure, message: string) {
    super(message)
    this.name = 'ExtensionInstallError'
    this.failure = failure
  }
}

/** The message of an unknown thrown value, for a failure report. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
