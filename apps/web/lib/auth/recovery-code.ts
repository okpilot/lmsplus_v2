import { adminClient } from '@repo/db/admin'
import { escapeLike } from '@/lib/utils/escape-like'

/** The send times are in Auth `app_metadata`, which only the service role can write. */
export const MAX_RECOVERY_CODES_PER_HOUR = 3
const RECOVERY_WINDOW_MS = 60 * 60 * 1000

/**
 * The id of the live user with this email, or null. No match, a query error and an email with `*`
 * all give null, so the caller answers the same and does not show which accounts exist.
 * `ilike`, because Auth stores addresses in lower case and `users.email` keeps the case that the
 * admin typed. The input is escaped, so it cannot add a wildcard.
 */
export async function findActiveUserIdByEmail(email: string): Promise<string | null> {
  // escapeLike maps `*` to `_`, so an exact lookup could match another account.
  if (email.includes('*')) return null

  const { data, error } = await adminClient
    .from('users')
    .select('id')
    .ilike('email', escapeLike(email))
    .is('deleted_at', null)
    .maybeSingle<{ id: string }>()

  if (error) {
    console.error('[findActiveUserIdByEmail] lookup failed:', error.message)
    return null
  }
  return data?.id ?? null
}

/**
 * True when the user has a row that is not deleted. A query error gives false. Read with the
 * service role, so the answer does not depend on how the caller signed in.
 */
export async function isLiveUser(userId: string): Promise<boolean> {
  const { data, error } = await adminClient
    .from('users')
    .select('id')
    .eq('id', userId)
    .is('deleted_at', null)
    .maybeSingle<{ id: string }>()

  if (error) {
    console.error('[isLiveUser] lookup failed:', error.message)
    return false
  }
  return data !== null
}

/**
 * Pure window filter: keeps only the timestamps within the last hour of
 * `now`. Exported so the throttle window logic is unit-testable without a
 * network/DB round trip.
 */
export function recentSends(timestamps: string[], now: number): string[] {
  return timestamps.filter((t) => {
    const ms = Date.parse(t)
    return !Number.isNaN(ms) && now - ms < RECOVERY_WINDOW_MS
  })
}

/** Narrows an Auth user's `app_metadata[key]` timestamp array to a string array. */
function readTimestamps(appMetadata: Record<string, unknown>, key: string): string[] {
  const raw = appMetadata[key]
  return Array.isArray(raw) ? raw.filter((t): t is string => typeof t === 'string') : []
}

/**
 * Records one more send in the user's `app_metadata` if the hourly limit allows it. `allowed` is
 * false at the limit and when the read or the write fails. Read, then write, without a lock: calls
 * at the same moment can exceed the limit (accepted).
 *
 * Sends only its own key: Auth merges `app_metadata` by top-level key. Sending the keys from this
 * read too would undo a change that Auth made to them in between.
 */
export async function claimRecoverySlot(userId: string): Promise<{ allowed: boolean }> {
  const { data, error } = await adminClient.auth.admin.getUserById(userId)
  if (error || !data.user) {
    console.error('[claimRecoverySlot] failed to read user:', error?.message ?? 'not found')
    return { allowed: false }
  }

  const existing = data.user.app_metadata ?? {}
  const pruned = recentSends(readTimestamps(existing, 'recovery_code_sent_at'), Date.now())
  if (pruned.length >= MAX_RECOVERY_CODES_PER_HOUR) {
    console.log('[claimRecoverySlot] throttled for user:', userId)
    return { allowed: false }
  }

  const { error: updateError } = await adminClient.auth.admin.updateUserById(userId, {
    app_metadata: { recovery_code_sent_at: [...pruned, new Date().toISOString()] },
  })
  if (updateError) {
    console.error('[claimRecoverySlot] failed to record send:', updateError.message)
    return { allowed: false }
  }
  return { allowed: true }
}

type RecoveryProperties = {
  email_otp?: string
  hashed_token?: string
}

async function generateRecoveryProperties(
  email: string,
  context: string,
): Promise<RecoveryProperties | null> {
  const { data, error } = await adminClient.auth.admin.generateLink({ type: 'recovery', email })
  if (error) {
    console.error(`[${context}] generateLink failed:`, error.message)
    return null
  }
  return data.properties ?? {}
}

/**
 * Issues a fresh recovery code via `generateLink`, returning only the
 * short-lived OTP — never the link itself. The forgot-password email carries a
 * code, not a clickable URL, because Supabase's own verify link is consumed by
 * a mail scanner's GET before the student clicks it.
 */
export async function issueRecoveryCode(email: string): Promise<string | null> {
  const properties = await generateRecoveryProperties(email, 'issueRecoveryCode')
  if (!properties) return null
  const code = properties.email_otp
  if (!code) {
    console.error('[issueRecoveryCode] generateLink returned no email_otp')
    return null
  }
  return code
}

/**
 * Issues a fresh recovery token via `generateLink` and returns only its
 * `hashed_token`. The admin set-password email links to our own
 * `/auth/set-password` page, which consumes the token with a POST (server
 * action `verifyOtp`) — a scanner's GET renders the form and consumes nothing.
 * One recovery token per user: issuing here voids an earlier code or link.
 */
export async function issueSetPasswordToken(email: string): Promise<string | null> {
  const properties = await generateRecoveryProperties(email, 'issueSetPasswordToken')
  if (!properties) return null
  const hashedToken = properties.hashed_token
  if (!hashedToken) {
    console.error('[issueSetPasswordToken] generateLink returned no hashed_token')
    return null
  }
  return hashedToken
}
