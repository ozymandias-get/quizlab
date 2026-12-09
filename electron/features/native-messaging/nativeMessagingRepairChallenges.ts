import crypto from 'crypto'

interface RepairChallenge {
  nonce: string
  expiresAt: number
}

const CHALLENGE_TTL_MS = 5 * 60 * 1000
const MAX_CHALLENGES = 32

/** Short-lived nonces for explicit revoked-profile re-pairing. */
export class NativeMessagingRepairChallenges {
  private readonly challenges = new Map<string, RepairChallenge>()

  issue(profileId: string, isProfileRevoked: boolean): string | null {
    if (!isProfileRevoked) return null

    const now = Date.now()
    for (const [key, entry] of this.challenges) {
      if (entry.expiresAt <= now) this.challenges.delete(key)
    }

    // A health poll of a running extension may run while the user is pairing.
    // Reuse an unexpired challenge instead of invalidating a pairing request.
    const existing = this.challenges.get(profileId)
    if (existing && existing.expiresAt > now) return existing.nonce

    // Bound requests from local processes that do not hold the pairing secret.
    if (this.challenges.size >= MAX_CHALLENGES) {
      const oldest = [...this.challenges.entries()].sort(
        (left, right) => left[1].expiresAt - right[1].expiresAt
      )[0]
      if (oldest) this.challenges.delete(oldest[0])
    }

    const nonce = crypto.randomBytes(24).toString('hex')
    this.challenges.set(profileId, { nonce, expiresAt: now + CHALLENGE_TTL_MS })
    return nonce
  }

  isValid(profileId: string, nonce: string): boolean {
    const pending = this.challenges.get(profileId)
    return pending !== undefined && pending.nonce === nonce && pending.expiresAt >= Date.now()
  }

  delete(profileId: string): void {
    this.challenges.delete(profileId)
  }

  clear(): void {
    this.challenges.clear()
  }
}
