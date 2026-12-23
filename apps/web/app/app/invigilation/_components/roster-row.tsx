'use client'

import { ChevronRight } from 'lucide-react'
import Link from 'next/link'
import { Fragment, useState } from 'react'
import { entryStatusText } from '@/app/app/admin/internal-exams/sittings/_utils/entry-text'
import { StatusText } from '@/components/kit/status-text'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field-error'
import { TableCell, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { endReasonDetail } from '@/lib/utils/ended-label'
import { ExamCountdownTimer } from '../../quiz/_components/exam-countdown-timer'
import type { AdmitErrorHandler } from '../_hooks/use-admit-error'
import { useAttemptNotes } from '../_hooks/use-attempt-notes'
import { type AdmitContext, actionsColumn, admittedText, canAdmit } from '../_utils/admit'
import { canAddNote, notesSuffix } from '../_utils/notes'
import { answeredText, lastActivityText, reportHref, resultText } from '../_utils/roster-cells'
import type { Viewer } from '../[sittingId]/load-sitting-view'
import type { RosterRow } from '../queries'
import { AdmitButton } from './admit-button'
import { AttemptNotes } from './attempt-notes'
import { RosterRowCodes } from './roster-row-codes'
import { RowActions } from './row-actions'

const NO_OP = () => {}

type Notes = ReturnType<typeof useAttemptNotes>

function TimeLeft({ row }: Readonly<{ row: RosterRow }>) {
  if (row.status !== 'running' || row.startedAtMs === null || row.timeLimitSeconds === null) {
    return <>—</>
  }
  return (
    <span className="flex flex-col">
      <ExamCountdownTimer
        key={`${row.sessionId}-${row.timeLimitSeconds}-${row.extraSeconds}`}
        timeLimitSeconds={row.timeLimitSeconds}
        extraSeconds={row.extraSeconds}
        extraCaption="staff"
        startedAt={row.startedAtMs}
        onExpired={NO_OP}
      />
    </span>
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

type DetailProps = {
  row: RosterRow
  admit: AdmitContext | null
  viewer: Viewer | null
  sittingId: string
  notes: Notes
}

function RowFacts({ row, sittingId }: Readonly<{ row: RosterRow; sittingId: string }>) {
  const endDetail = endReasonDetail(row.endReason, row.endReasonText)
  const report = reportHref(row, sittingId)
  return (
    <>
      <p>Last activity (UTC): {lastActivityText(row)}</p>
      {row.admittedAt !== null && <p>Admitted (UTC): {admittedText(row)}</p>}
      <p className="lg:hidden">Answered: {answeredText(row)}</p>
      <div className="lg:hidden">
        Result: <Result row={row} />
      </div>
      {endDetail !== null && <p className="whitespace-pre-wrap wrap-anywhere">{endDetail}</p>}
      {report !== null && (
        <p>
          <Link
            href={report}
            aria-label={`View report for ${row.subjectShort}, ${row.name}`}
            className="text-foreground underline underline-offset-2"
          >
            View report
          </Link>
        </p>
      )}
    </>
  )
}

function RosterRowDetail({ row, admit, viewer, sittingId, notes }: Readonly<DetailProps>) {
  return (
    <TableRow>
      <TableCell />
      <TableCell
        colSpan={actionsColumn(admit) ? 6 : 5}
        className="space-y-1 whitespace-normal text-caption text-muted-foreground"
      >
        <RosterRowCodes row={row} />
        <RowFacts row={row} sittingId={sittingId} />
        <AttemptNotes
          row={row}
          sittingId={sittingId}
          status={admit?.status ?? null}
          viewer={admit ? viewer : null}
          state={notes.state}
          reloading={notes.reloading}
          load={notes.load}
          reload={notes.reload}
        />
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

function StatusCell({ row }: Readonly<{ row: RosterRow }>) {
  const { label, tone } = entryStatusText({ ...row, passed: null })
  return (
    <TableCell>
      <StatusText label={label} tone={tone} />
      {row.admittedAt !== null && (
        <span className="block text-caption text-muted-foreground">Admitted</span>
      )}
    </TableCell>
  )
}

type ActionsCellProps = {
  row: RosterRow
  admit: AdmitContext
  sittingId: string
  onError: AdmitErrorHandler
  error: string | null
  onAdded: () => void
}

function ActionButtons({ row, admit, sittingId, onError, onAdded }: Readonly<ActionsCellProps>) {
  return (
    <div className="flex items-center justify-end gap-2">
      {canAdmit(row, admit.status) && (
        <AdmitButton
          entryId={row.entryId}
          name={row.name}
          subjectShort={row.subjectShort}
          mode={admit.mode}
          onError={(message) => onError(row.entryId, message)}
        />
      )}
      {row.sessionId !== null && canAddNote(row, admit.status) && (
        <RowActions
          key={row.sessionId}
          row={{ ...row, sessionId: row.sessionId }}
          sittingId={sittingId}
          sittingStatus={admit.status}
          onAdded={onAdded}
        />
      )}
    </div>
  )
}

function ActionsCell(props: Readonly<ActionsCellProps>) {
  return (
    <TableCell className="w-1/4 whitespace-normal text-right">
      <ActionButtons {...props} />
      <FieldError role="alert" className="justify-end break-words text-left">
        {props.error}
      </FieldError>
    </TableCell>
  )
}

type CandidateProps = { row: RosterRow; birthDate: string | null }

function CandidateCell({ row, birthDate }: Readonly<CandidateProps>) {
  return (
    <TableCell className="max-lg:whitespace-normal">
      <span className="font-medium">{row.name}</span>
      <span className="ml-2 text-caption text-muted-foreground">
        {row.subjectShort}
        {notesSuffix(row.noteCount)}
      </span>
      {birthDate !== null && (
        <span className="block text-caption text-muted-foreground">{birthDate}</span>
      )}
      {row.email !== null && (
        <span className="block whitespace-normal wrap-anywhere text-caption text-muted-foreground">
          {row.email}
        </span>
      )}
    </TableCell>
  )
}

type SummaryProps = CandidateProps & {
  open: boolean
  onToggle: () => void
  admit: AdmitContext | null
  sittingId: string
  onError: AdmitErrorHandler
  error: string | null
  onAdded: () => void
}

function RosterRowSummary(props: Readonly<SummaryProps>) {
  const { row, birthDate, open, onToggle, admit, ...cell } = props
  return (
    <TableRow>
      <TableCell className="w-10">
        <RowToggle name={row.name} open={open} onToggle={onToggle} />
      </TableCell>
      <CandidateCell row={row} birthDate={birthDate} />
      <StatusCell row={row} />
      <TableCell className="max-lg:hidden tabular-nums">{answeredText(row)}</TableCell>
      <TableCell className="tabular-nums">
        <TimeLeft row={row} />
      </TableCell>
      <TableCell className="max-lg:hidden">
        <Result row={row} />
      </TableCell>
      {admit !== null && actionsColumn(admit) && <ActionsCell row={row} admit={admit} {...cell} />}
    </TableRow>
  )
}

type ViewProps = CandidateProps & {
  admit: AdmitContext | null
  viewer: Viewer | null
  sittingId: string
  onError: AdmitErrorHandler
  error: string | null
}

function useRowToggle(row: RosterRow) {
  const [open, setOpen] = useState(false)
  const notes = useAttemptNotes(row.sessionId ?? '')
  const toggle = () => {
    if (open) notes.reset()
    else if (row.sessionId !== null && row.noteCount > 0) void notes.load()
    setOpen(!open)
  }
  return { open, notes, toggle }
}

export function RosterRowView(props: Readonly<ViewProps>) {
  const { row, birthDate, admit, viewer, sittingId, onError, error } = props
  const { open, notes, toggle } = useRowToggle(row)
  return (
    <Fragment>
      <RosterRowSummary
        row={row}
        birthDate={birthDate}
        open={open}
        onToggle={toggle}
        admit={admit}
        sittingId={sittingId}
        onError={onError}
        error={error}
        onAdded={open ? notes.reload : notes.reset}
      />
      {open ? (
        <RosterRowDetail
          row={row}
          admit={admit}
          viewer={viewer}
          sittingId={sittingId}
          notes={notes}
        />
      ) : null}
    </Fragment>
  )
}
