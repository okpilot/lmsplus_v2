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
import { ExamCountdownTimer } from '../../quiz/_components/exam-countdown-timer'
import { type AdmitErrorHandler, useAdmitError } from '../_hooks/use-admit-error'
import { type AdmitContext, admitColumn, admittedText, canAdmit } from '../_utils/admit'
import { answeredText, lastActivityText, resultText } from '../_utils/roster-cells'
import type { RosterRow } from '../queries'
import { AdmitButton } from './admit-button'

const NO_OP = () => {}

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

function RosterRowDetail({ row, showAdmit }: Readonly<{ row: RosterRow; showAdmit: boolean }>) {
  return (
    <TableRow>
      <TableCell />
      <TableCell
        colSpan={showAdmit ? 6 : 5}
        className="space-y-1 text-caption text-muted-foreground"
      >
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
  error: string | null
}

function StatusCell({ row }: Readonly<{ row: RosterRow }>) {
  return (
    <TableCell>
      <StatusText label={ENTRY_STATUS_LABEL[row.status]} />
      {row.admittedAt !== null && (
        <span className="block text-caption text-muted-foreground">Admitted</span>
      )}
    </TableCell>
  )
}

type AdmitCellProps = {
  row: RosterRow
  admit: AdmitContext | null
  onError: AdmitErrorHandler
  error: string | null
}

function AdmitCell({ row, admit, onError, error }: Readonly<AdmitCellProps>) {
  return (
    <TableCell className="w-1/4 whitespace-normal text-right">
      {admit && canAdmit(row, admit.status) && (
        <AdmitButton
          entryId={row.entryId}
          name={row.name}
          subjectShort={row.subjectShort}
          mode={admit.mode}
          onError={(message) => onError(row.entryId, message)}
        />
      )}
      <FieldError role="alert" className="justify-end break-words text-left">
        {error}
      </FieldError>
    </TableCell>
  )
}

function RosterRowSummary({ row, open, onToggle, admit, onError, error }: Readonly<SummaryProps>) {
  return (
    <TableRow>
      <TableCell className="w-10">
        <RowToggle name={row.name} open={open} onToggle={onToggle} />
      </TableCell>
      <TableCell className="max-lg:whitespace-normal">
        <span className="font-medium">{row.name}</span>
        <span className="ml-2 text-caption text-muted-foreground">{row.subjectShort}</span>
      </TableCell>
      <StatusCell row={row} />
      <TableCell className="max-lg:hidden tabular-nums">{answeredText(row)}</TableCell>
      <TableCell className="tabular-nums">
        <TimeLeft row={row} />
      </TableCell>
      <TableCell className="max-lg:hidden">
        <Result row={row} />
      </TableCell>
      {admitColumn(admit) && <AdmitCell row={row} admit={admit} onError={onError} error={error} />}
    </TableRow>
  )
}

function RosterRowView({
  row,
  admit,
  onError,
  error,
}: Readonly<{
  row: RosterRow
  admit: AdmitContext | null
  onError: AdmitErrorHandler
  error: string | null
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
        error={error}
      />
      {open ? <RosterRowDetail row={row} showAdmit={admitColumn(admit)} /> : null}
    </Fragment>
  )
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

function RosterHead({ admit }: Readonly<{ admit: AdmitContext | null }>) {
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
        {admitColumn(admit) && (
          <TableHead className="w-1/4 text-right">
            <span className="sr-only">Actions</span>
          </TableHead>
        )}
      </TableRow>
    </TableHeader>
  )
}

export function RosterTable({
  rows,
  totalCount,
  admit,
}: Readonly<{ rows: RosterRow[]; totalCount: number; admit: AdmitContext | null }>) {
  const [error, report] = useAdmitError(rows, admit)
  if (rows.length === 0) return <EmptyRoster />
  return (
    <Table>
      <RosterCaption shown={rows.length} total={totalCount} />
      <RosterHead admit={admit} />
      <TableBody>
        {rows.map((r) => (
          <RosterRowView
            key={r.entryId}
            row={r}
            admit={admit}
            onError={report}
            error={error?.entryId === r.entryId ? error.text : null}
          />
        ))}
      </TableBody>
    </Table>
  )
}
