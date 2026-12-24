export type ConsentVersions = { tos: string; privacy: string }

const CURRENT: ConsentVersions = { tos: 'v1.0', privacy: 'v1.1' }

/**
 * All released pairs, oldest first. For a new version of a document, move the current pair up and
 * change `CURRENT`: all users then accept again. The pair before the current one still counts
 * while a quiz or exam runs, and on the page where staff supervise an exam session.
 */
export const CONSENT_VERSION_PAIRS: readonly ConsentVersions[] = [
  { tos: 'v1.0', privacy: 'v1.0' },
  CURRENT,
]

export const CURRENT_TOS_VERSION = CURRENT.tos
export const CURRENT_PRIVACY_VERSION = CURRENT.privacy

/**
 * Cookie name used by proxy to skip DB lookups on every request.
 *
 * Named `__consent_u` (not `__consent`) so a rollout never rewrites the
 * pre-existing `__consent` cookie: Vercel Skew Protection (the `x-deployment-id`
 * header Next sends on every Server Action and RSC request) keeps an in-progress
 * quiz's requests on the OLD deployment, whose proxy still checks the old cookie
 * name and value. A same-named rewrite would bounce that quiz to /consent
 * mid-session; a new name leaves the old cookie untouched for old deployments.
 */
export const CONSENT_COOKIE = '__consent_u'
