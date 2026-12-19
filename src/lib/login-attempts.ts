// Single-process guard for the standalone deployment. Reserve before bcrypt
// so simultaneous attempts count. Expiry is fixed even if retries continue.
export function createLoginAttempts() {
  const attempts = new Map<string, { count: number; until: number }>()
  const key = (email: string) => email.trim().toLowerCase()
  return {
    reserve(email: string, now = Date.now()) {
      const id = key(email)
      const entry = attempts.get(id)
      if (entry && now < entry.until) {
        if (entry.count >= 8) return false
        entry.count++
        return true
      }
      attempts.delete(id)
      if (attempts.size >= 10000) {
        const oldest = attempts.keys().next().value
        if (oldest !== undefined) attempts.delete(oldest)
      }
      attempts.set(id, { count: 1, until: now + 60_000 })
      return true
    },
    clear(email: string) {
      attempts.delete(key(email))
    },
  }
}

export const loginAttempts = createLoginAttempts()
