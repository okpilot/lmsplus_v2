'use client'

import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { CardListRow } from '@/components/ui/card'
import { sittingModeLabel } from '@/lib/utils/sitting-mode-label'
import { useNow } from '../_hooks/use-now'
import type { AvailableInternalExam } from '../queries'
import {
  canStart,
  formatAbsolute,
  formatRelative,
  sittingHint,
  sittingWhen,
} from './sitting-captions'

type SittingInfo = NonNullable<AvailableInternalExam['sitting']>

function SittingCaption({ sitting }: Readonly<{ sitting: SittingInfo }>) {
  const when = sitting.scheduledAt ? sittingWhen(sitting.scheduledAt) : null
  const mode = sitting.mode ? sittingModeLabel(sitting.mode) : null
  const caption = [when, mode].filter(Boolean).join(' · ')
  if (!caption) return null
  return <p className="mt-1 text-caption text-muted-foreground">{caption}</p>
}

function ExpiryCaption({
  expiresAt,
  now,
  id,
}: Readonly<{ expiresAt: string; now: number | null; id: string }>) {
  const relative = now === null ? '' : formatRelative(expiresAt, new Date(now))
  return (
    <p id={id} className="mt-1 text-caption text-muted-foreground">
      Expires {formatAbsolute(expiresAt)}
      {relative && (
        <>
          {' '}
          <span className="text-muted-foreground">({relative})</span>
        </>
      )}
    </p>
  )
}

type RowProps = {
  row: AvailableInternalExam
  onStart: (row: AvailableInternalExam) => void
}

function RowLayout({
  row,
  onStart,
  caption,
  hint,
  disabled,
  describedBy,
}: Readonly<
  RowProps & {
    caption: ReactNode
    hint?: ReactNode
    disabled: boolean
    describedBy: string
  }
>) {
  return (
    <CardListRow
      role="listitem"
      data-testid={`available-row-${row.id}`}
      className="flex items-center justify-between gap-4"
    >
      <div className="min-w-0">
        <p className="text-label-strong text-foreground">
          {row.subjectShort ? `${row.subjectShort} — ` : ''}
          {row.subjectName}
        </p>
        {caption}
        {hint}
      </div>
      <Button
        type="button"
        onClick={() => onStart(row)}
        disabled={disabled}
        aria-describedby={describedBy}
        data-testid="start-button"
      >
        Start
      </Button>
    </CardListRow>
  )
}

function SittingRow({ row, onStart, sitting }: Readonly<RowProps & { sitting: SittingInfo }>) {
  const open = canStart(sitting.status, row.admitted)
  const hintId = `available-hint-${row.id}`
  return (
    <RowLayout
      row={row}
      onStart={onStart}
      caption={<SittingCaption sitting={sitting} />}
      hint={
        <p id={hintId} className="mt-1 text-caption text-muted-foreground">
          {sittingHint(sitting.status, row.admitted)}
        </p>
      }
      disabled={!open}
      describedBy={hintId}
    />
  )
}

function LegacyRow({ row, onStart }: Readonly<RowProps>) {
  const now = useNow()
  const expiryId = `available-expiry-${row.id}`
  const expiresMs = Date.parse(row.expiresAt)
  return (
    <RowLayout
      row={row}
      onStart={onStart}
      caption={<ExpiryCaption expiresAt={row.expiresAt} now={now} id={expiryId} />}
      disabled={now !== null && expiresMs <= now}
      describedBy={expiryId}
    />
  )
}

export function AvailableRow({ row, onStart }: Readonly<RowProps>) {
  return row.sitting ? (
    <SittingRow row={row} onStart={onStart} sitting={row.sitting} />
  ) : (
    <LegacyRow row={row} onStart={onStart} />
  )
}
