import Link from 'next/link'
import { StatusText } from '@/components/kit/status-text'
import { Card, CardContent, CardListRow } from '@/components/ui/card'
import { EmptyNote } from '@/components/ui/empty'
import { Heading } from '@/components/ui/heading'
import { modeLabel } from '@/lib/constants/exam-modes'
import { type EndInfo, endedStatus, toEndInfo } from '@/lib/utils/ended-label'
import { scoreColor } from '@/lib/utils/score-color'
import type { RecentSession } from '../types'
import { formatRelativeTime } from './student-table-helpers'

type Props = Readonly<{ sessions: RecentSession[] }>

export function RecentActivityList({ sessions }: Readonly<Props>) {
  return (
    <Card>
      <CardContent>
        <Heading level={2}>Recent Activity</Heading>
      </CardContent>
      {sessions.length === 0 ? (
        <CardContent>
          <EmptyNote variant="inline" className="py-6 text-center">
            No sessions yet.
          </EmptyNote>
        </CardContent>
      ) : (
        <div className="divide-y divide-border">
          {sessions.map((session) => (
            <ActivityRow key={session.sessionId} session={session} />
          ))}
        </div>
      )}
    </Card>
  )
}

function ActivityRow({ session }: Readonly<{ session: RecentSession }>) {
  return (
    <CardListRow
      render={<Link href={`/app/admin/dashboard/sessions/${session.sessionId}`} />}
      className="flex w-full items-center justify-between gap-3 text-label text-left transition-colors hover:bg-accent focus-visible:outline focus-visible:outline-focus focus-visible:-outline-offset-focus focus-visible:outline-ring"
    >
      <div className="min-w-0 flex-1">
        <p className="font-medium truncate">{session.studentName ?? 'Unknown student'}</p>
        <p className="text-caption text-muted-foreground truncate">
          {session.subjectName ?? 'Unknown subject'}
        </p>
      </div>
      <div className="shrink-0 flex items-center gap-2">
        <span className="text-caption text-muted-foreground">{modeLabel(session.mode)}</span>
        <ActivityScore
          score={session.scorePercentage}
          voided={session.voidedAt != null}
          endedBy={toEndInfo(session.endReason, session.endActor)}
        />
        <span className="text-caption text-muted-foreground whitespace-nowrap">
          {formatRelativeTime(session.endedAt, Date.now())}
        </span>
      </div>
    </CardListRow>
  )
}

function ActivityScore({
  score,
  voided,
  endedBy,
}: Readonly<{ score: number | null; voided: boolean; endedBy: EndInfo | null }>) {
  if (voided) {
    const { label, tone } = endedStatus(endedBy, 'Voided')
    return <StatusText label={label} tone={tone} />
  }
  if (score === null) return <span className="text-muted-foreground">—</span>
  return (
    <span className="tabular-nums font-semibold" style={{ color: scoreColor(score) }}>
      {Math.round(score)}%
    </span>
  )
}
