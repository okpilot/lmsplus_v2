'use client'

import { NOTE_MAX_CHARS } from '@repo/db/schema'
import { type RefObject, useId, useState } from 'react'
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

type FieldProps = {
  id: string
  label: string
  text: string
  pending: boolean
  onChange: (v: string) => void
  max?: number
}

export function NoteField({
  id,
  label,
  text,
  pending,
  onChange,
  max = NOTE_MAX_CHARS,
}: Readonly<FieldProps>) {
  const counterId = useId()
  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={id} className="block text-label text-muted-foreground">
        {label}
      </label>
      <Textarea
        id={id}
        value={text}
        maxLength={max}
        disabled={pending}
        aria-describedby={counterId}
        className="min-h-field-note field-sizing-fixed wrap-anywhere"
        onChange={(e) => onChange(e.target.value)}
      />
      <span id={counterId} className="block text-caption tabular-nums text-muted-foreground">
        {`${text.length} / ${max}`}
      </span>
    </div>
  )
}

type FooterProps = {
  submitLabel: string
  pending: boolean
  ready: boolean
  destructive?: boolean
  onCancel: () => void
  onSubmit: () => void
}

export function AttemptFooter({
  submitLabel,
  pending,
  ready,
  destructive = false,
  onCancel,
  onSubmit,
}: Readonly<FooterProps>) {
  return (
    <DialogFooter>
      <Button variant="outline" disabled={pending} onClick={onCancel}>
        Cancel
      </Button>
      <LoadingButton
        variant={destructive ? 'destructive' : undefined}
        loading={pending}
        disabled={!ready}
        onClick={onSubmit}
      >
        {submitLabel}
      </LoadingButton>
    </DialogFooter>
  )
}

function useAttemptForm(p: Readonly<Props>) {
  const { mode, onOpenChange, initialText = '', call, onDone } = p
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
  return { text, setText, action, trimmed, ready, close }
}

/** Add or edit one staff note; the text is kept on failure. */
export function AttemptDialog(props: Readonly<Props>) {
  const { mode, open, onOpenChange, description, finalFocus, textareaId } = props
  const { text, setText, action, trimmed, ready, close } = useAttemptForm(props)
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
        <NoteField
          id={textareaId}
          label="Note"
          text={text}
          pending={action.pending}
          onChange={setText}
        />
        <FieldError role="alert">{action.error}</FieldError>
        <AttemptFooter
          submitLabel={COPY[mode].submit}
          pending={action.pending}
          ready={ready}
          onCancel={close}
          onSubmit={() => void action.run({ text: trimmed })}
        />
      </DialogContent>
    </Dialog>
  )
}
