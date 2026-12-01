'use client'

import { useId, useRef, useState } from 'react'
import { RowMenu } from '@/components/admin/row-menu'
import { MenuItem } from '@/components/ui/menu'
import { addAttemptNote } from '../actions/add-attempt-note'
import type { RosterRow } from '../queries'
import { AttemptDialog } from './attempt-dialog'

type Props = { row: RosterRow & { sessionId: string }; sittingId: string; onAdded: () => void }

/** "⋯" menu of one candidate row: Add note. */
export function RowActions({ row, sittingId, onAdded }: Readonly<Props>) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const id = useId()
  return (
    <>
      <RowMenu label={`Actions for ${row.name}`} triggerRef={triggerRef}>
        <MenuItem onClick={() => setOpen(true)}>Add note</MenuItem>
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
    </>
  )
}
