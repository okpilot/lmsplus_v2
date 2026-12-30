/** The start as the server stored it, in ms; null when it is missing or not a date. */
export function parseStartedAt(startedAt: string | undefined): number | null {
  const parsed = Date.parse(startedAt ?? '')
  return Number.isFinite(parsed) ? parsed : null
}
