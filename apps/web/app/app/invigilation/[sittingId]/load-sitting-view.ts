import { LoadFailure } from '../load-failure'
import { getRoster, getSitting, type SittingDetail } from '../queries'
import { shouldPoll } from './should-poll'

type Roster = Awaited<ReturnType<typeof getRoster>>

export type SittingView =
  | { degraded: false; sitting: SittingDetail; roster: Roster; poll: boolean }
  | { degraded: true; sitting: SittingDetail | null; roster: Roster | null; poll: boolean }

export async function loadSittingView(id: string): Promise<SittingView> {
  const [s, r] = await Promise.allSettled([getSitting(id), getRoster(id)])
  for (const x of [s, r]) {
    if (x.status === 'rejected' && !(x.reason instanceof LoadFailure)) throw x.reason
  }
  if (s.status === 'fulfilled' && r.status === 'fulfilled') {
    return {
      degraded: false,
      sitting: s.value,
      roster: r.value,
      poll: shouldPoll(s.value, Date.now()),
    }
  }
  return {
    degraded: true,
    sitting: s.status === 'fulfilled' ? s.value : null,
    roster: r.status === 'fulfilled' ? r.value : null,
    poll: s.status === 'fulfilled' ? shouldPoll(s.value, Date.now()) : true,
  }
}
