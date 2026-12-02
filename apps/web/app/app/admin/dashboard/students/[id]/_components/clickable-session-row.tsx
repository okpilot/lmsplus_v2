'use client'

import { useRouter } from 'next/navigation'
import { StatusText } from '@/components/kit/status-text'
import { TableCell, TableRow } from '@/components/ui/table'
import { modeLabel } from '@/lib/constants/exam-modes'
import { endedStatus, toEndInfo } from '@/lib/utils/ended-label'
import { formatCorrectFraction } from '@/lib/utils/format-correct-fraction'
import type { StudentSession } from '../../../types'
import { formatDate, formatDuration } from './session-table-helpers'

export function ClickableSessionRow({ session: s }: Readonly<{ session: StudentSession }>) {
  const router = useRouter()
  const navigate = () => router.push(`/app/admin/dashboard/sessions/${s.sessionId}`)

  return (
    <TableRow
      tabIndex={0}
      className="cursor-pointer hover:bg-accent focus-visible:outline focus-visible:outline-focus focus-visible:-outline-offset-focus focus-visible:outline-ring"
      onClick={navigate}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          navigate()
        }
      }}
    >
      <TableCell>{formatDate(s.endedAt)}</TableCell>
      <TableCell>{s.subjectName ?? '\u2014'}</TableCell>
      <TableCell>{s.topicName ?? '\u2014'}</TableCell>
      <TableCell>{modeLabel(s.mode)}</TableCell>
      <ScoreCell session={s} />
      <AnsweredCell session={s} />
      <TableCell>{formatDuration(s.startedAt, s.endedAt)}</TableCell>
    </TableRow>
  )
}

function scoreText(s: StudentSession): string {
  return s.scorePercentage === null ? '\u2014' : `${s.scorePercentage}%`
}

function ScoreCell({ session: s }: Readonly<{ session: StudentSession }>) {
  const { label, tone } = endedStatus(toEndInfo(s.endReason, s.endActor), 'Voided')
  return (
    <TableCell>
      {s.voidedAt == null ? scoreText(s) : <StatusText label={label} tone={tone} />}
    </TableCell>
  )
}

function AnsweredCell({ session: s }: Readonly<{ session: StudentSession }>) {
  const text =
    s.voidedAt == null ? formatCorrectFraction(s.correctCount, s.answeredItems) : '\u2014'
  return <TableCell>{text}</TableCell>
}
