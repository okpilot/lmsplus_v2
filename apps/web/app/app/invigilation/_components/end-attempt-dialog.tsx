'use client'

import { END_REASON_TEXT_MAX, END_REASONS } from '@repo/db/schema'
import { type RefObject, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { FieldError } from '@/components/ui/field-error'
import { Label } from '@/components/ui/label'
import { Radio, RadioGroup } from '@/components/ui/radio-group'
import { END_REASON_KIND_LABEL, type EndReason } from '@/lib/utils/ended-label'
import { useRecordAction } from '../_hooks/use-record-action'
import { AttemptFooter, NoteField } from './attempt-dialog'

type Result = { success: true } | { success: false; error: string }
type Entry = { reason: EndReason; text: string }

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** `<name>, <subject short>.` */
  lead: string
  call: (input: Entry) => Promise<Result>
  /** Runs after a successful end, once the dialog is closed. */
  onDone: () => void
  finalFocus?: RefObject<HTMLElement | null>
  textareaId: string
}

const KIND_SENTENCE: Record<EndReason, string> = {
  misconduct: 'Ends the attempt as void for misconduct. No score; it counts as an attempt.',
  technical:
    'Ends the attempt as void. No score; it does not count as an attempt, and the student can sit this exam in a later sitting.',
}

function isReason(v: unknown): v is EndReason {
  return END_REASONS.some((r) => r === v)
}

type PickerProps = {
  value: EndReason | null
  disabled: boolean
  onChange: (r: EndReason) => void
}

function ReasonPicker({ value, disabled, onChange }: Readonly<PickerProps>) {
  return (
    <RadioGroup
      aria-label="Reason"
      value={value}
      disabled={disabled}
      onValueChange={(v) => {
        if (isReason(v)) onChange(v)
      }}
      className="grid gap-2 sm:grid-cols-2"
    >
      {END_REASONS.map((r) => (
        <Label
          key={r}
          className="cursor-pointer gap-2 text-body text-foreground has-data-disabled:cursor-not-allowed"
        >
          <Radio value={r} />
          <span className="peer-data-disabled:opacity-disabled">{END_REASON_KIND_LABEL[r]}</span>
        </Label>
      ))}
    </RadioGroup>
  )
}

function useEndForm(p: Readonly<Props>) {
  const { onOpenChange, call, onDone } = p
  const [reason, setReason] = useState<EndReason | null>(null)
  const [text, setText] = useState('')
  const reset = () => {
    setReason(null)
    setText('')
  }
  const action = useRecordAction<Entry>(async (input) => {
    const result = await call(input)
    if (result.success) {
      reset()
      onOpenChange(false)
      onDone()
    }
    return result
  })
  const trimmed = text.trim()
  const ready = reason !== null && trimmed.length > 0
  const close = () => {
    reset()
    action.reset()
    onOpenChange(false)
  }
  return { reason, setReason, text, setText, action, trimmed, ready, close }
}

/** Ends one running attempt with a kind and required text; both are kept on failure. */
export function EndAttemptDialog(props: Readonly<Props>) {
  const { open, onOpenChange, lead, finalFocus, textareaId } = props
  const f = useEndForm(props)
  const { reason, action } = f
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (action.pending) return
        if (next) onOpenChange(true)
        else f.close()
      }}
    >
      <DialogContent className="sm:max-w-dialog-md" finalFocus={finalFocus}>
        <DialogHeader>
          <DialogTitle>End exam</DialogTitle>
          <DialogDescription>
            {lead}
            {reason !== null && ` ${KIND_SENTENCE[reason]}`}
          </DialogDescription>
        </DialogHeader>
        <ReasonPicker value={reason} disabled={action.pending} onChange={f.setReason} />
        <NoteField
          id={textareaId}
          label="Reason shown to the candidate"
          text={f.text}
          pending={action.pending}
          onChange={f.setText}
          max={END_REASON_TEXT_MAX}
        />
        <p className="text-caption text-muted-foreground">
          The candidate sees this text on their report.
        </p>
        <FieldError role="alert">{action.error}</FieldError>
        <AttemptFooter
          submitLabel="End exam"
          destructive
          pending={action.pending}
          ready={f.ready}
          onCancel={f.close}
          onSubmit={() => {
            if (reason) void action.run({ reason, text: f.trimmed })
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
