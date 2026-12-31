import { z } from 'zod'
import { RECOVERY_PENDING_SECONDS } from './recovery-pending-cookie'
import type { readVerifiedClaims } from './verify-session-user'

const CLOCK_SKEW_SECONDS = 60

// A second factor adds a method to `amr`: the second-factor work must extend this list.
const RecoveryMethods = z
  .array(z.object({ method: z.literal('otp'), timestamp: z.number() }))
  .min(1)

const SignInMethods = z.array(z.object({ method: z.string() }))

/** True only for a sign-in by a mailed code or link that is recent by the server's clock. */
export function isRecoverySignIn(claims: Awaited<ReturnType<typeof readVerifiedClaims>>): boolean {
  const amr = RecoveryMethods.safeParse(claims?.amr)
  if (!amr.success) return false
  const now = Date.now() / 1000
  return amr.data.every(({ timestamp }) => {
    const age = now - timestamp
    return age <= RECOVERY_PENDING_SECONDS && age >= -CLOCK_SKEW_SECONDS
  })
}

/** True when one of the sign-in methods of the session is the password. */
export function isPasswordSignIn(claims: Awaited<ReturnType<typeof readVerifiedClaims>>): boolean {
  const amr = SignInMethods.safeParse(claims?.amr)
  return amr.success && amr.data.some(({ method }) => method === 'password')
}
