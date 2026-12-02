'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { PassFailStatus, StatusText } from '@/components/kit/status-text'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { endedStatus, toEndInfo } from '@/lib/utils/ended-label'
import { formatUtc } from '@/lib/utils/format-utc'
import type { InternalExamHistoryEntry } from '../queries'

type Props = { rows: InternalExamHistoryEntry[] }

function formatAbsolute(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return formatUtc(d, { dateStyle: 'short', timeStyle: 'short' }, { label: false })
}

function formatScore(score: number | null): string {
  if (score === null || Number.isNaN(score)) return '—'
  return `${Math.round(score)}%`
}

function resultCell(r: InternalExamHistoryEntry) {
  if (r.voidedAt) {
    const { label, tone } = endedStatus(toEndInfo(r.endReason, r.endActor), 'Voided')
    return <StatusText label={label} tone={tone} />
  }
  if (r.passed === null) return <span className="text-muted-foreground">—</span>
  return <PassFailStatus passed={r.passed} />
}

export function MyReportsTab({ rows }: Readonly<Props>) {
  if (rows.length === 0) {
    return (
      <Empty data-testid="reports-empty">
        <EmptyDescription>No internal exam attempts yet.</EmptyDescription>
      </Empty>
    )
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="min-w-col-sm">Subject</TableHead>
          <TableHead className="w-inset-lg">Attempt</TableHead>
          <TableHead className="w-col-md">Started (UTC)</TableHead>
          <TableHead className="w-col-md">Ended (UTC)</TableHead>
          <TableHead className="w-col-xs">Score</TableHead>
          <TableHead className="w-col-code">Result</TableHead>
          <TableHead className="w-col-code">Answered</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <ReportRow key={r.id} row={r} />
        ))}
      </TableBody>
    </Table>
  )
}

function ReportRow({ row: r }: Readonly<{ row: InternalExamHistoryEntry }>) {
  const router = useRouter()
  const href = `/app/internal-exam/report?session=${r.id}`
  const label = r.subjectName || r.subjectShort || '—'
  const navigate = () => router.push(href)

  return (
    <TableRow
      data-testid={`report-row-${r.id}`}
      tabIndex={0}
      onClick={navigate}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          navigate()
        }
      }}
      className="cursor-pointer hover:bg-accent focus-visible:outline focus-visible:outline-focus focus-visible:-outline-offset-focus focus-visible:outline-ring"
    >
      <TableCell>
        <Link
          href={href}
          prefetch={false}
          onClick={(e) => e.stopPropagation()}
          className="font-medium text-foreground no-underline focus-visible:underline"
        >
          {label}
        </Link>
      </TableCell>
      <TableCell className="tabular-nums">
        {r.attemptNumber == null ? '—' : `#${r.attemptNumber}`}
      </TableCell>
      <TableCell className="text-caption text-muted-foreground">
        {formatAbsolute(r.startedAt)}
      </TableCell>
      <TableCell className="text-caption text-muted-foreground">
        {formatAbsolute(r.endedAt)}
      </TableCell>
      <TableCell className="text-label-strong tabular-nums">
        {formatScore(r.scorePercentage)}
      </TableCell>
      <TableCell>{resultCell(r)}</TableCell>
      <TableCell className="text-caption tabular-nums">
        {r.voidedAt ? '—' : `${r.answeredCount}/${r.totalQuestions}`}
      </TableCell>
    </TableRow>
  )
}
