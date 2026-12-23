import { type BirthDates, getSittingBirthDates } from '../birth-dates-query'
import { getIncidents, type Incidents } from '../incidents-query'
import { LoadFailure } from '../load-failure'
import { getRoster, getSitting, type SittingDetail } from '../queries'
import { staffOrLoadFailure } from '../staff-or-load-failure'
import { shouldPoll } from './should-poll'

type Roster = Awaited<ReturnType<typeof getRoster>>

export type Viewer = { userId: string; role: 'admin' | 'instructor' }

async function getViewer(): Promise<Viewer> {
  const { userId, role } = await staffOrLoadFailure()
  return { userId, role }
}

type ViewExtras = {
  viewer?: Viewer | null
  incidents?: Incidents | null
  /** null = the read failed. */
  birthDates: BirthDates | null
}

export type SittingView = ViewExtras &
  (
    | { degraded: false; sitting: SittingDetail; roster: Roster; poll: boolean }
    | { degraded: true; sitting: SittingDetail | null; roster: Roster | null; poll: true }
  )

/** The value of a settled read, or null when it did not load. Any other rejection, as a redirect, goes on. */
function loaded<T>(result: PromiseSettledResult<T>): T | null {
  if (result.status === 'fulfilled') return result.value
  if (result.reason instanceof LoadFailure) return null
  throw result.reason
}

export async function loadSittingView(id: string): Promise<SittingView> {
  // The roster waits for the sitting read: it settles overdue attempts first.
  const [s, v, i] = await Promise.allSettled([getSitting(id), getViewer(), getIncidents(id)])
  const [r, b] = await Promise.allSettled([getRoster(id), getSittingBirthDates(id)])
  const sitting = loaded(s)
  const roster = loaded(r)
  const extras = { viewer: loaded(v), incidents: loaded(i), birthDates: loaded(b) }
  if (sitting && roster) {
    return { degraded: false, sitting, roster, poll: shouldPoll(sitting, Date.now()), ...extras }
  }
  return { degraded: true, sitting, roster, poll: true, ...extras }
}
