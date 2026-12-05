'use client'

import { useId, useRef, useState } from 'react'
import { RowMenu } from '@/components/admin/row-menu'
import { MenuItem } from '@/components/ui/menu'
import type { SittingStatus } from '@/lib/utils/sitting-status'
import { useDeadlinePassed } from '../_hooks/use-deadline-passed'
import { canEndAttempt, canExtendAttempt, extendDeadlineMs } from '../_utils/notes'
import type { RosterRow } from '../queries'
import { type RowDialog, RowDialogs } from './row-action-dialogs'

type Props = {
  row: RosterRow & { sessionId: string }
  sittingId: string
  sittingStatus: SittingStatus
  onAdded: () => void
}

/** "⋯" menu of one candidate row: Add note, Extend time, End exam. */
export function RowActions({ row, sittingId, sittingStatus, onAdded }: Readonly<Props>) {
  const [dialog, setDialog] = useState<RowDialog | null>(null)
  const deadlinePassed = useDeadlinePassed(extendDeadlineMs(row))
  const triggerRef = useRef<HTMLButtonElement>(null)
  const id = useId()
  const canEnd = canEndAttempt(row, sittingStatus)
  const canExtend = canExtendAttempt(row, sittingStatus) && !deadlinePassed
  return (
    <>
      <RowMenu label={`Actions for ${row.name}`} triggerRef={triggerRef}>
        <MenuItem onClick={() => setDialog('note')}>Add note</MenuItem>
        {canExtend && <MenuItem onClick={() => setDialog('extend')}>Extend time</MenuItem>}
        {canEnd && <MenuItem onClick={() => setDialog('end')}>End exam</MenuItem>}
      </RowMenu>
      <RowDialogs
        row={row}
        sittingId={sittingId}
        active={dialog}
        setActive={setDialog}
        onDone={onAdded}
        finalFocus={triggerRef}
        id={id}
      />
    </>
  )
}
