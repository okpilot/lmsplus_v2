'use client'

import { type RefObject, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useRecordAction } from '../_hooks/use-record-action'

type Result = { success: true } | { success: false; error: string }

type Props = {
  label: string
  title: string
  description: string
  confirmLabel: string
  run: () => Promise<Result>
  finalFocus?: RefObject<HTMLElement | null>
}

function useConfirmedRun(run: Props['run']) {
  const [open, setOpen] = useState(false)
  const action = useRecordAction<void>(async () => {
    const result = await run()
    if (result.success) setOpen(false)
    return result
  })
  return { open, setOpen, action }
}

/** Ghost text button that confirms, then runs a soft delete closed over its ids. */
export function DeleteRecordButton(props: Readonly<Props>) {
  const { label, title, description, confirmLabel } = props
  const { open, setOpen, action } = useConfirmedRun(props.run)
  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)}>
        {label}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) action.reset()
        }}
        title={title}
        description={description}
        confirmLabel={confirmLabel}
        pending={action.pending}
        error={action.error}
        onConfirm={() => void action.run()}
        finalFocus={props.finalFocus}
      />
    </>
  )
}
