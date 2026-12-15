import type { EntryStatus } from '@/app/app/admin/internal-exams/sittings/types'

const STARTED: ReadonlySet<EntryStatus> = new Set([
  'running',
  'finished',
  'voided_attempt',
  'discarded',
])
const NOT_STARTED: ReadonlySet<EntryStatus> = new Set([
  'no_code',
  'voided',
  'expired',
  'waiting',
  'ready',
])

/** Roster rows of an open sitting: a started exam has a session; a not-started one becomes absent on close. */
export function startCounts(rows: readonly Readonly<{ status: EntryStatus }>[]): {
  started: number
  notStarted: number
  running: number
} {
  let started = 0
  let notStarted = 0
  let running = 0
  for (const { status } of rows) {
    if (status === 'running') running++
    if (STARTED.has(status)) started++
    else if (NOT_STARTED.has(status)) notStarted++
  }
  return { started, notStarted, running }
}
