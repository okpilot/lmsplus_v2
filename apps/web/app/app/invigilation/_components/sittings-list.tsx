import Link from 'next/link'
import { statusLabel } from '@/app/app/admin/internal-exams/sittings/_components/sitting-labels'
import { formatListDate } from '@/app/app/admin/internal-exams/sittings/_utils/format-dates'
import { EmptyDescription } from '@/components/ui/empty'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { sittingModeLabel } from '@/lib/utils/sitting-mode-label'
import { listQuery } from '../list-query'
import type { SittingListRow } from '../queries'
import type { SittingScope } from '../sitting-scopes'

type Props = {
  rows: SittingListRow[]
  scope: SittingScope
  page: number
  role: 'admin' | 'instructor'
}

const EMPTY_COPY: Record<SittingScope, string> = {
  today: 'No sittings today.',
  upcoming: 'No upcoming sittings.',
  past: 'No past sittings.',
}

export function SittingsList({ rows, scope, page, role }: Readonly<Props>) {
  if (rows.length === 0)
    return <EmptyDescription className="p-card">{EMPTY_COPY[scope]}</EmptyDescription>
  const showInvigilator = role === 'admin'
  const showMode = role === 'instructor'
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Date (UTC)</TableHead>
          <TableHead>Status</TableHead>
          {showMode && <TableHead className="hidden lg:table-cell">Mode</TableHead>}
          {showInvigilator && <TableHead className="hidden lg:table-cell">Invigilator</TableHead>}
          <TableHead className="hidden lg:table-cell">Candidates</TableHead>
          <TableHead>Not started</TableHead>
          <TableHead>Running</TableHead>
          <TableHead>Finished</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.id}>
            <TableCell>
              <Link
                href={`/app/invigilation/${r.id}${listQuery(scope, page)}`}
                className="font-medium text-foreground no-underline focus-visible:underline"
              >
                {formatListDate(r.scheduledAt)}
              </Link>
            </TableCell>
            <TableCell>{statusLabel(r.status)}</TableCell>
            {showMode && (
              <TableCell className="hidden lg:table-cell">{sittingModeLabel(r.mode)}</TableCell>
            )}
            {showInvigilator && (
              <TableCell className="hidden lg:table-cell">{r.invigilatorName}</TableCell>
            )}
            <TableCell className="hidden tabular-nums lg:table-cell">{r.candidates}</TableCell>
            <TableCell className="tabular-nums">{r.unstartedCodes}</TableCell>
            <TableCell className="tabular-nums">{r.running}</TableCell>
            <TableCell className="tabular-nums">{r.finished}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
