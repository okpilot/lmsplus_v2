import { redirect } from 'next/navigation'

type DbError = { message: string; code?: string } | null

/** True for the refusal of `api_guard.check_request` in the database. */
export const isSignInEnded = (error: DbError): boolean => error?.code === 'sign_in_ended'

/**
 * Sends a person with an ended sign-in to the sign-out address. No other error does this: a fault of
 * a key or a clock must not end a live sign-in.
 */
export function redirectIfSignInEnded(error: DbError): void {
  if (isSignInEnded(error)) redirect('/auth/signout')
}
