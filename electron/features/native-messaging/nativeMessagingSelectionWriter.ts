import type {
  PersistedExtensionProfile,
  PersistedExtensionProfiles,
  PersistedRevokedProfile
} from './nativeMessagingProfiles.js'
import type { NativeMessagingProfileSnapshotWriter } from './nativeMessagingProfileSnapshotWriter.js'

/** The persisted profile state, without the format version the writer adds. */
export type ProfileLiveState = Omit<PersistedExtensionProfiles, 'version'>

/**
 * Serializes the selection/profile writes and dispatches their snapshots.
 *
 * A pairing, a user click and a restart recovery all change the same two
 * values. Serializing them is what keeps the memory and the disk from
 * disagreeing: every writer persists first and commits after its own write,
 * so the last committed write is the only state either side holds.
 *
 * The live profile state stays in the manager that owns it; this writer only
 * sequences the tasks and reads that state through `readLiveState` when a
 * queued write actually runs.
 */
export class NativeMessagingSelectionWriter {
  private selectionWrite: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly persistence: NativeMessagingProfileSnapshotWriter,
    private readonly readLiveState: () => ProfileLiveState
  ) {}

  /** Runs one selection write after the previous one finished. */
  runSelectionWrite<T>(task: () => Promise<T>): Promise<T> {
    const run = this.selectionWrite.catch(() => undefined).then(task)
    this.selectionWrite = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  /**
   * Writes the names and the selection, one write at a time.
   *
   * The snapshot is built when the write runs, not when it is queued: a name
   * change that was queued before a selection was committed must not write the
   * old selection back to disk after the new one landed. Only the caller that
   * commits a selection passes it explicitly; every other write carries the
   * state that is committed at that moment.
   */
  persistProfiles(selection?: {
    selectedProfileId: string | null
    selectionVersion: number
    autoSelectProfile?: boolean
  }): Promise<void> {
    return this.persistence.enqueue(() => {
      const live = this.readLiveState()
      const state = selection ?? live
      return {
        selectedProfileId: state.selectedProfileId,
        selectionVersion: state.selectionVersion,
        autoSelectProfile: state.autoSelectProfile ?? live.autoSelectProfile,
        nextProfileNumber: live.nextProfileNumber,
        profiles: live.profiles,
        revokedProfiles: live.revokedProfiles
      }
    })
  }

  /** Writes one explicit snapshot, after the previous write finished. */
  writeProfileSnapshot(state: {
    selectedProfileId: string | null
    selectionVersion: number
    autoSelectProfile: boolean
    nextProfileNumber?: number
    profiles: PersistedExtensionProfile[]
    revokedProfiles: PersistedRevokedProfile[]
  }): Promise<void> {
    return this.persistence.enqueue(() => ({
      ...state,
      nextProfileNumber: state.nextProfileNumber ?? this.readLiveState().nextProfileNumber
    }))
  }
}
