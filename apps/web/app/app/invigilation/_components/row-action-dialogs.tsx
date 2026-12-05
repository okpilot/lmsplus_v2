'use client'

import type { RefObject } from 'react'
import { addAttemptNote } from '../actions/add-attempt-note'
import { endAttempt } from '../actions/end-attempt'
import { extendAttempt } from '../actions/extend-attempt'
import type { RosterRow } from '../queries'
import { AttemptDialog } from './attempt-dialog'
import { EndAttemptDialog } from './end-attempt-dialog'
import { ExtendAttemptDialog } from './extend-attempt-dialog'

export type RowDialog = 'note' | 'extend' | 'end'

type Props = {
  row: RosterRow & { sessionId: string }
  sittingId: string
  active: RowDialog | null
  setActive: (next: RowDialog | null) => void
  onDone: () => void
  finalFocus: RefObject<HTMLButtonElement | null>
  id: string
}

type BindProps = Pick<Props, 'active' | 'setActive' | 'onDone' | 'finalFocus' | 'id'>

function dialogProps(kind: RowDialog, p: BindProps) {
  return {
    open: p.active === kind,
    onOpenChange: (o: boolean) => p.setActive(o ? kind : null),
    onDone: p.onDone,
    finalFocus: p.finalFocus,
    textareaId: `${kind}-${p.id}`,
  }
}

/** The three dialogs of one candidate row; `active` says which is open. */
export function RowDialogs(props: Readonly<Props>) {
  const { row, sittingId } = props
  const lead = `${row.name}, ${row.subjectShort}.`
  return (
    <>
      <AttemptDialog
        mode="add"
        {...dialogProps('note', props)}
        description={`${lead} Visible to staff only; not shown to the candidate.`}
        call={({ text }) => addAttemptNote({ sessionId: row.sessionId, sittingId, text })}
      />
      <ExtendAttemptDialog
        {...dialogProps('extend', props)}
        lead={lead}
        extraSeconds={row.extraSeconds}
        call={({ seconds, reason }) =>
          extendAttempt({ sessionId: row.sessionId, sittingId, seconds, reason })
        }
      />
      <EndAttemptDialog
        {...dialogProps('end', props)}
        lead={lead}
        call={({ reason, text }) =>
          endAttempt({ sessionId: row.sessionId, sittingId, reason, text })
        }
      />
    </>
  )
}
