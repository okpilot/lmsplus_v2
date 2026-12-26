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

/** The proxy compares this cookie, so it does not read the consent from the database each time. */
export const CONSENT_COOKIE = '__consent_u'
