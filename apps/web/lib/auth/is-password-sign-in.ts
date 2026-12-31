import { z } from 'zod'
import type { readVerifiedClaims } from './verify-session-user'

const SignInMethods = z.array(z.object({ method: z.string() }))

/** True when one of the sign-in methods of the session is the password. */
export function isPasswordSignIn(claims: Awaited<ReturnType<typeof readVerifiedClaims>>): boolean {
  const amr = SignInMethods.safeParse(claims?.amr)
  return amr.success && amr.data.some(({ method }) => method === 'password')
}
