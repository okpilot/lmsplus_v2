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
    }
  | {
      degraded: true
      sitting: SittingDetail | null
      roster: Roster | null
      poll: true
      viewer?: Viewer | null
    }

export async function loadSittingView(id: string): Promise<SittingView> {
  const [s, r, v] = await Promise.allSettled([getSitting(id), getRoster(id), getViewer()])
  for (const x of [s, r, v]) {
    if (x.status === 'rejected' && !(x.reason instanceof LoadFailure)) throw x.reason
  }
  const viewer = v.status === 'fulfilled' ? v.value : null
  if (s.status === 'fulfilled' && r.status === 'fulfilled') {
    return {
      degraded: false,
      sitting: s.value,
      roster: r.value,
      poll: shouldPoll(s.value, Date.now()),
      viewer,
    }
  }
  return {
    degraded: true,
    sitting: s.status === 'fulfilled' ? s.value : null,
    roster: r.status === 'fulfilled' ? r.value : null,
    poll: true,
    viewer,
  }
}
