'use client'

import { useId, useRef, useState } from 'react'
import { RowMenu } from '@/components/admin/row-menu'
import { MenuItem } from '@/components/ui/menu'
import type { SittingStatus } from '@/lib/utils/sitting-status'
import { canEndAttempt } from '../_utils/notes'
import { addAttemptNote } from '../actions/add-attempt-note'
import { endAttempt } from '../actions/end-attempt'
import type { RosterRow } from '../queries'
import { AttemptDialog } from './attempt-dialog'
import { EndAttemptDialog } from './end-attempt-dialog'

type Props = {
  row: RosterRow & { sessionId: string }
  sittingId: string
  sittingStatus: SittingStatus
  onAdded: () => void
}

/** "⋯" menu of one candidate row: Add note, End exam. */
export function RowActions({ row, sittingId, sittingStatus, onAdded }: Readonly<Props>) {
  const [open, setOpen] = useState(false)
  const [endOpen, setEndOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const id = useId()
  const canEnd = canEndAttempt(row, sittingStatus)
  return (
    <>
      <RowMenu label={`Actions for ${row.name}`} triggerRef={triggerRef}>
        <MenuItem onClick={() => setOpen(true)}>Add note</MenuItem>
        {canEnd && <MenuItem onClick={() => setEndOpen(true)}>End exam</MenuItem>}
      </RowMenu>
      <AttemptDialog
        mode="add"
        open={open}
        onOpenChange={setOpen}
        description={`${row.name}, ${row.subjectShort}. Visible to staff only; not shown to the candidate.`}
        call={({ text }) => addAttemptNote({ sessionId: row.sessionId, sittingId, text })}
        onDone={onAdded}
        finalFocus={triggerRef}
        textareaId={`note-${id}`}
      />
      {(canEnd || endOpen) && (
        <EndAttemptDialog
          open={endOpen}
          onOpenChange={setEndOpen}
          lead={`${row.name}, ${row.subjectShort}.`}
          call={({ reason, text }) =>
            endAttempt({ sessionId: row.sessionId, sittingId, reason, text })
          }
          onDone={onAdded}
          finalFocus={triggerRef}
          textareaId={`end-${id}`}
        />
      )}
    </>
  )
}
