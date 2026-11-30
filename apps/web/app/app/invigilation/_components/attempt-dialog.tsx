'use client'

import { NOTE_MAX_CHARS } from '@repo/db/schema'
import { type RefObject, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { FieldError } from '@/components/ui/field-error'
import { LoadingButton } from '@/components/ui/loading-button'
import { Textarea } from '@/components/ui/textarea'
import { useRecordAction } from '../_hooks/use-record-action'

type Result = { success: true } | { success: false; error: string }

type Props = {
  mode: 'add' | 'edit'
  open: boolean
  onOpenChange: (open: boolean) => void
  description: string
  /** Edit: the current text. Remount (key) when it changes. */
  initialText?: string
  call: (input: { text: string }) => Promise<Result>
  /** Runs after a successful save, once the dialog is closed. */
  onDone: () => void
  finalFocus?: RefObject<HTMLElement | null>
  textareaId: string
}

const COPY = {
  add: { title: 'Add note', submit: 'Add note' },
  edit: { title: 'Edit note', submit: 'Save changes' },
} as const

/** Add or edit one staff note; the text is kept on failure. */
export function AttemptDialog({
  mode,
  open,
  onOpenChange,
  description,
  initialText = '',
  call,
  onDone,
  finalFocus,
  textareaId,
}: Readonly<Props>) {
  const [text, setText] = useState(initialText)
  const action = useRecordAction<{ text: string }>(async (input) => {
    const result = await call(input)
    if (result.success) {
      setText(initialText)
      onOpenChange(false)
      onDone()
    }
    return result
  })
  const trimmed = text.trim()
  const ready = trimmed.length > 0 && (mode === 'add' || trimmed !== initialText)
  const close = () => {
    setText(initialText)
    action.reset()
    onOpenChange(false)
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (action.pending) return
        if (next) onOpenChange(true)
        else close()
      }}
    >
      <DialogContent className="sm:max-w-dialog-md" finalFocus={finalFocus}>
        <DialogHeader>
          <DialogTitle>{COPY[mode].title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <label
          htmlFor={textareaId}
          className="block min-w-0 space-y-1 text-label text-muted-foreground"
        >
          Note
          <Textarea
            id={textareaId}
            value={text}
            maxLength={NOTE_MAX_CHARS}
            disabled={action.pending}
            className="min-h-24 field-sizing-fixed break-all"
            onChange={(e) => setText(e.target.value)}
          />
          <span className="block text-caption tabular-nums">{`${text.length} / ${NOTE_MAX_CHARS}`}</span>
        </label>
        <FieldError role="alert">{action.error}</FieldError>
        <DialogFooter>
          <Button variant="outline" disabled={action.pending} onClick={close}>
            Cancel
          </Button>
          <LoadingButton
            loading={action.pending}
            disabled={!ready}
            onClick={() => void action.run({ text: trimmed })}
          >
            {COPY[mode].submit}
          </LoadingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
