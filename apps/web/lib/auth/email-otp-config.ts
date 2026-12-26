/**
 * Lifetime of an emailed code or link. It must equal `otp_expiry` in `supabase/config.toml` (a
 * test compares them) and `mailer_otp_exp` in the production Dashboard (equal on 2026-10-18).
 */
export const EMAIL_OTP_EXPIRY_SECONDS = 3600

/** Human wording of the OTP lifetime for email and UI copy, e.g. "1 hour". */
export function formatOtpLifetime(): string {
  const hours = EMAIL_OTP_EXPIRY_SECONDS / 3600
  return hours === 1 ? '1 hour' : `${hours} hours`
}
