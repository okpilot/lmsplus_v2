'use client'

import { useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { addSittingIncident } from '../actions/add-sitting-incident'
import { IncidentDialog } from './incident-dialog'

/** Header button that opens the log-incident dialog. */
export function LogIncidentButton({ sittingId }: Readonly<{ sittingId: string }>) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const id = useId()
  return (
    <>
      <Button ref={triggerRef} type="button" variant="outline" onClick={() => setOpen(true)}>
        Log incident
      </Button>
      <IncidentDialog
        mode="add"
        open={open}
        onOpenChange={setOpen}
        description="Recorded for this sitting. Visible to staff only."
        call={(input) => addSittingIncident({ sittingId, ...input })}
        finalFocus={triggerRef}
        textareaId={`incident-${id}`}
      />
    </>
  )
}
