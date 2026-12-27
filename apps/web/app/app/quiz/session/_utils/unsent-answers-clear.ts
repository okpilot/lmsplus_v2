// Apart from unsent-answers.ts, so that the sign-out button of every page does not load zod.
const KEY_PREFIX = 'quiz-unsent:'

/** The tab-scoped key of the answers that are not sent yet, for one person and one session. */
export const unsentKey = (userId: string, sessionId: string) =>
  `${KEY_PREFIX}${userId}:${sessionId}`

export function removeStoredValue(key: string): void {
  try {
    sessionStorage.removeItem(key)
  } catch {
    // Without storage there is nothing to remove.
  }
}

/** For a session that has ended. */
export function clearUnsent(userId: string, sessionId: string): void {
  removeStoredValue(unsentKey(userId, sessionId))
}

/** For a sign-out: the answers of every person and session in this tab. */
export function clearAllUnsent(): void {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(KEY_PREFIX)) removeStoredValue(key)
    }
  } catch {
    // Without storage there is nothing to remove.
  }
}
