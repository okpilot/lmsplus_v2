'use client'

import { EXTEND_CAP_SECONDS, EXTEND_PRESETS, EXTEND_REASON_MAX } from '@repo/db/schema'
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
import { useRecordAction } from '../_hooks/use-record-action'
import { AttemptFooter, NoteField } from './attempt-dialog'

type Result = { success: true } | { success: false; error: string }
type Preset = (typeof EXTEND_PRESETS)[number]
type Entry = { seconds: Preset; reason: string }

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** `<name>, <subject short>.` */
  lead: string
  extraSeconds: number
  call: (input: Entry) => Promise<Result>
  /** Runs after a successful extension, once the dialog is closed. */
  onDone: () => void
  finalFocus?: RefObject<HTMLElement | null>
  textareaId: string
}

const DEFAULT_PRESET: Preset = EXTEND_PRESETS[0]

function toPreset(v: unknown): Preset | null {
  return EXTEND_PRESETS.find((p) => p === Number(v)) ?? null
}

type PickerProps = {
  value: Preset | null
  extraSeconds: number
  disabled: boolean
  onChange: (p: Preset) => void
}

function PresetPicker({ value, extraSeconds, disabled, onChange }: Readonly<PickerProps>) {
  return (
    <RadioGroup
      aria-label="Add time"
      value={value === null ? '' : String(value)}
      disabled={disabled}
      onValueChange={(v) => {
        const p = toPreset(v)
        if (p !== null) onChange(p)
      }}
      className="grid gap-2 sm:grid-cols-3"
    >
      {EXTEND_PRESETS.map((p) => (
        <Label
          key={p}
          className="cursor-pointer gap-2 text-body text-foreground has-data-disabled:cursor-not-allowed"
        >
          <Radio value={String(p)} disabled={extraSeconds + p > EXTEND_CAP_SECONDS} />
          <span className="peer-data-disabled:opacity-disabled">+{p / 60} min</span>
        </Label>
      ))}
    </RadioGroup>
  )
}

function effectivePreset(seconds: Preset, extraSeconds: number): Preset | null {
  return extraSeconds + seconds <= EXTEND_CAP_SECONDS ? seconds : null
}

type CloseArgs = {
  pending: boolean
  reset: () => void
  resetAction: () => void
  onOpenChange: (open: boolean) => void
}

function useDialogClose({ pending, reset, resetAction, onOpenChange }: Readonly<CloseArgs>) {
  const close = () => {
    reset()
    resetAction()
    onOpenChange(false)
  }
  const handleOpenChange = (next: boolean) => {
    if (pending) return
    if (next) onOpenChange(true)
    else close()
  }
  return { close, handleOpenChange }
}

function useExtendForm(p: Readonly<Props>) {
  const { onOpenChange, call, onDone, extraSeconds } = p
  const [seconds, setSeconds] = useState<Preset>(DEFAULT_PRESET)
  const [text, setText] = useState('')
  const effective = effectivePreset(seconds, extraSeconds)
  const reset = () => {
    setSeconds(DEFAULT_PRESET)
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
  const { close, handleOpenChange } = useDialogClose({
    pending: action.pending,
    reset,
    resetAction: action.reset,
    onOpenChange,
  })
  const submit = () => {
    if (effective !== null) void action.run({ seconds: effective, reason: trimmed })
  }
  return { effective, setSeconds, text, setText, action, trimmed, close, handleOpenChange, submit }
}

function AddedCaption({ extraSeconds }: Readonly<{ extraSeconds: number }>) {
  if (extraSeconds <= 0) return null
  return (
    <p className="text-caption text-muted-foreground">
      {`${Math.round(extraSeconds / 60)} min added so far, up to ${EXTEND_CAP_SECONDS / 60} min.`}
    </p>
  )
}

type FieldsProps = {
  f: ReturnType<typeof useExtendForm>
  extraSeconds: number
  textareaId: string
}

function ExtendFields({ f, extraSeconds, textareaId }: Readonly<FieldsProps>) {
  const { action } = f
  return (
    <>
      <PresetPicker
        value={f.effective}
        extraSeconds={extraSeconds}
        disabled={action.pending}
        onChange={f.setSeconds}
      />
      <AddedCaption extraSeconds={extraSeconds} />
      <NoteField
        id={textareaId}
        label="Reason"
        text={f.text}
        pending={action.pending}
        onChange={f.setText}
        max={EXTEND_REASON_MAX}
      />
      <FieldError role="alert">{action.error}</FieldError>
    </>
  )
}

/** Adds a preset amount of time to one running attempt with a required reason. */
export function ExtendAttemptDialog(props: Readonly<Props>) {
  const { open, lead, extraSeconds, finalFocus, textareaId } = props
  const f = useExtendForm(props)
  return (
    <Dialog open={open} onOpenChange={f.handleOpenChange}>
      <DialogContent className="sm:max-w-dialog-md" finalFocus={finalFocus}>
        <DialogHeader>
          <DialogTitle>Extend time</DialogTitle>
          <DialogDescription>{lead}</DialogDescription>
        </DialogHeader>
        <ExtendFields f={f} extraSeconds={extraSeconds} textareaId={textareaId} />
        <AttemptFooter
          submitLabel="Extend time"
          pending={f.action.pending}
          ready={f.effective !== null && f.trimmed.length > 0}
          onCancel={f.close}
          onSubmit={f.submit}
        />
      </DialogContent>
    </Dialog>
  )
}
