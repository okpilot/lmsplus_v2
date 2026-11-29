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
import type { SittingListRow } from '../queries'
import type { SittingScope } from '../sitting-scopes'

type Props = {
  rows: SittingListRow[]
  scope: SittingScope
  role: 'admin' | 'instructor'
}

const EMPTY_COPY: Record<SittingScope, string> = {
  today: 'No sittings today.',
  upcoming: 'No upcoming sittings.',
  past: 'No past sittings.',
}

export function SittingsList({ rows, scope, role }: Readonly<Props>) {
  if (rows.length === 0)
    return <EmptyDescription className="p-card">{EMPTY_COPY[scope]}</EmptyDescription>
  const showInvigilator = role === 'admin'
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Date (UTC)</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Mode</TableHead>
          {showInvigilator && <TableHead>Invigilator</TableHead>}
          <TableHead>Candidates</TableHead>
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
                href={`/app/invigilation/${r.id}`}
                className="font-medium text-foreground no-underline focus-visible:underline"
              >
                {formatListDate(r.scheduledAt)}
              </Link>
            </TableCell>
            <TableCell>{statusLabel(r.status)}</TableCell>
            <TableCell>{sittingModeLabel(r.mode)}</TableCell>
            {showInvigilator && <TableCell>{r.invigilatorName}</TableCell>}
            <TableCell className="tabular-nums">{r.candidates}</TableCell>
            <TableCell className="tabular-nums">{r.unstartedCodes}</TableCell>
            <TableCell className="tabular-nums">{r.running}</TableCell>
            <TableCell className="tabular-nums">{r.finished}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
