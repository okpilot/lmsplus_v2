'use client'

import { ChevronRight } from 'lucide-react'
import { Fragment, useState } from 'react'
import { ENTRY_STATUS_LABEL } from '@/app/app/admin/internal-exams/sittings/_utils/entry-text'
import { StatusText } from '@/components/kit/status-text'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty'
import { FieldError } from '@/components/ui/field-error'
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { cn } from '@/lib/utils'
import type { SittingMode } from '@/lib/utils/sitting-mode-label'
import type { SittingStatus } from '@/lib/utils/sitting-status'
import { ExamCountdownTimer } from '../../quiz/_components/exam-countdown-timer'
import { admittedText, canAdmit } from '../_utils/admit'
import { answeredText, lastActivityText, resultText } from '../_utils/roster-cells'
import type { RosterRow } from '../queries'
import { AdmitButton } from './admit-button'

const NO_OP = () => {}

type AdmitErrorHandler = (entryId: string, name: string, message: string | null) => void
type RowError = { entryId: string; name: string; message: string }

export type AdmitContext = { sittingId: string; status: SittingStatus; mode: SittingMode }

function TimeLeft({ row }: Readonly<{ row: RosterRow }>) {
  if (row.status !== 'running' || row.startedAtMs === null || row.timeLimitSeconds === null) {
    return <>—</>
  }
  return (
    <ExamCountdownTimer
      key={`${row.sessionId}-${row.timeLimitSeconds}`}
      timeLimitSeconds={row.timeLimitSeconds}
      startedAt={row.startedAtMs}
      onExpired={NO_OP}
    />
  )
}

function Result({ row }: Readonly<{ row: RosterRow }>) {
  const t = resultText(row)
  if (!t) return <>—</>
  return (
    <span className="inline-flex items-center gap-2">
      <StatusText label={t.label} tone={t.tone} />
      <span className="tabular-nums">{t.score}</span>
    </span>
  )
}

function RosterRowDetail({ row }: Readonly<{ row: RosterRow }>) {
  return (
    <TableRow>
      <TableCell />
      <TableCell colSpan={6} className="space-y-1 text-caption text-muted-foreground">
        <p>Last activity (UTC): {lastActivityText(row)}</p>
        {row.admittedAt !== null && <p>Admitted (UTC): {admittedText(row)}</p>}
        <p className="lg:hidden">Answered: {answeredText(row)}</p>
        <div className="lg:hidden">
          Result: <Result row={row} />
        </div>
      </TableCell>
    </TableRow>
  )
}

function RowToggle({
  name,
  open,
  onToggle,
}: Readonly<{ name: string; open: boolean; onToggle: () => void }>) {
  return (
    <Button
      type="button"
      aria-expanded={open}
      aria-label={`${open ? 'Hide' : 'Show'} details for ${name}`}
      onClick={onToggle}
      variant="ghost"
      size="icon-sm"
    >
      <ChevronRight
        className={cn('size-icon-sm transition-transform', open && 'rotate-90')}
        aria-hidden
      />
    </Button>
  )
}

type SummaryProps = {
  row: RosterRow
  open: boolean
  onToggle: () => void
  admit: AdmitContext | null
  onError: AdmitErrorHandler
}

function RosterRowSummary({ row, open, onToggle, admit, onError }: Readonly<SummaryProps>) {
  return (
    <TableRow>
      <TableCell className="w-10">
        <RowToggle name={row.name} open={open} onToggle={onToggle} />
      </TableCell>
      <TableCell>
        <span className="font-medium">{row.name}</span>
        <span className="ml-2 text-caption text-muted-foreground">{row.subjectShort}</span>
      </TableCell>
      <TableCell>
        <StatusText label={ENTRY_STATUS_LABEL[row.status]} />
        {row.admittedAt !== null && (
          <span className="block text-caption text-muted-foreground">Admitted</span>
        )}
      </TableCell>
      <TableCell className="max-lg:hidden tabular-nums">{answeredText(row)}</TableCell>
      <TableCell className="tabular-nums">
        <TimeLeft row={row} />
      </TableCell>
      <TableCell className="max-lg:hidden">
        <Result row={row} />
      </TableCell>
      <TableCell className="text-right">
        {admit && canAdmit(row, admit.status) && (
          <AdmitButton
            entryId={row.entryId}
            sittingId={admit.sittingId}
            name={row.name}
            mode={admit.mode}
            onError={(message) => onError(row.entryId, row.name, message)}
          />
        )}
      </TableCell>
    </TableRow>
  )
}

function RosterRowView({
  row,
  admit,
  onError,
}: Readonly<{
  row: RosterRow
  admit: AdmitContext | null
  onError: AdmitErrorHandler
}>) {
  const [open, setOpen] = useState(false)
  return (
    <Fragment>
      <RosterRowSummary
        row={row}
        open={open}
        onToggle={() => setOpen((o) => !o)}
        admit={admit}
        onError={onError}
      />
      {open ? <RosterRowDetail row={row} /> : null}
    </Fragment>
  )
}

function useAdmitError(): [RowError | null, AdmitErrorHandler] {
  const [error, setError] = useState<RowError | null>(null)
  const report: AdmitErrorHandler = (entryId, name, message) =>
    setError((cur) => {
      if (message !== null) return { entryId, name, message }
      return cur?.entryId === entryId ? null : cur
    })
  return [error, report]
}

function EmptyRoster() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyDescription>No candidates in this sitting.</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

function RosterCaption({ shown, total }: Readonly<{ shown: number; total: number }>) {
  if (total <= shown) return null
  return <TableCaption>{`Showing ${shown} of ${total}`}</TableCaption>
}

function RosterHead() {
  return (
    <TableHeader>
      <TableRow>
        <TableHead className="w-10">
          <span className="sr-only">Details</span>
        </TableHead>
        <TableHead>Candidate</TableHead>
        <TableHead>Status</TableHead>
        <TableHead className="max-lg:hidden">Answered</TableHead>
        <TableHead>Time left</TableHead>
        <TableHead className="max-lg:hidden">Result</TableHead>
        <TableHead>
          <span className="sr-only">Actions</span>
        </TableHead>
      </TableRow>
    </TableHeader>
  )
}

function errorText(error: RowError | null): string | null {
  return error ? `${error.name}: ${error.message}` : null
}

export function RosterTable({
  rows,
  totalCount,
  admit,
}: Readonly<{ rows: RosterRow[]; totalCount: number; admit: AdmitContext | null }>) {
  const [error, report] = useAdmitError()
  if (rows.length === 0) return <EmptyRoster />
  return (
    <>
      <FieldError role="alert">{errorText(error)}</FieldError>
      <Table>
        <RosterCaption shown={rows.length} total={totalCount} />
        <RosterHead />
        <TableBody>
          {rows.map((r) => (
            <RosterRowView key={r.entryId} row={r} admit={admit} onError={report} />
          ))}
        </TableBody>
      </Table>
    </>
  )
}
