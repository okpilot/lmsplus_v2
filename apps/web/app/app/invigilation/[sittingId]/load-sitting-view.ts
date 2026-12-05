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

export type SittingView =
  | {
      degraded: false
      sitting: SittingDetail
      roster: Roster
      poll: boolean
      viewer?: Viewer | null
      incidents?: Incidents | null
    }
  | {
      degraded: true
      sitting: SittingDetail | null
      roster: Roster | null
      poll: true
      viewer?: Viewer | null
      incidents?: Incidents | null
    }

export async function loadSittingView(id: string): Promise<SittingView> {
  // The sitting read goes first: it settles overdue attempts before the roster reads.
  const [s] = await Promise.allSettled([getSitting(id)])
  const [r, v, i] = await Promise.allSettled([getRoster(id), getViewer(), getIncidents(id)])
  for (const x of [s, r, v, i]) {
    if (x.status === 'rejected' && !(x.reason instanceof LoadFailure)) throw x.reason
  }
  const viewer = v.status === 'fulfilled' ? v.value : null
  const incidents = i.status === 'fulfilled' ? i.value : null
  if (s.status === 'fulfilled' && r.status === 'fulfilled') {
    return {
      degraded: false,
      sitting: s.value,
      roster: r.value,
      poll: shouldPoll(s.value, Date.now()),
      viewer,
      incidents,
    }
  }
  return {
    degraded: true,
    sitting: s.status === 'fulfilled' ? s.value : null,
    roster: r.status === 'fulfilled' ? r.value : null,
    poll: true,
    viewer,
    incidents,
  }
}
