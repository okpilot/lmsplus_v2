'use client'

import { INCIDENT_CATEGORIES, type IncidentCategory } from '@repo/db/schema'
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
import { INCIDENT_CATEGORY_LABEL } from '../_utils/incident-text'
import { AttemptFooter, NoteField } from './attempt-dialog'

type Result = { success: true } | { success: false; error: string }
type Entry = { category: IncidentCategory; text: string }

type Props = {
  mode: 'add' | 'edit'
  open: boolean
  onOpenChange: (open: boolean) => void
  description: string
  /** Edit: the current entry. Remount (key) when it changes. */
  initial?: Entry
  call: (input: Entry) => Promise<Result>
  finalFocus?: RefObject<HTMLElement | null>
  textareaId: string
}

const COPY = {
  add: { title: 'Log incident', submit: 'Log incident' },
  edit: { title: 'Edit incident', submit: 'Save changes' },
} as const

function isCategory(v: unknown): v is IncidentCategory {
  return INCIDENT_CATEGORIES.some((c) => c === v)
}

type PickerProps = {
  value: IncidentCategory | null
  disabled: boolean
  onChange: (c: IncidentCategory) => void
}

function CategoryPicker({ value, disabled, onChange }: Readonly<PickerProps>) {
  return (
    <RadioGroup
      aria-label="Category"
      value={value}
      disabled={disabled}
      onValueChange={(v) => {
        if (isCategory(v)) onChange(v)
      }}
      className="grid gap-2 sm:grid-cols-2"
    >
      {INCIDENT_CATEGORIES.map((c) => (
        <Label
          key={c}
          className="cursor-pointer gap-2 text-body text-foreground has-data-disabled:cursor-not-allowed"
        >
          <Radio value={c} />
          <span className="peer-data-disabled:opacity-disabled">{INCIDENT_CATEGORY_LABEL[c]}</span>
        </Label>
      ))}
    </RadioGroup>
  )
}

function useIncidentForm(p: Readonly<Props>) {
  const { mode, onOpenChange, initial, call } = p
  const [category, setCategory] = useState<IncidentCategory | null>(initial?.category ?? null)
  const [text, setText] = useState(initial?.text ?? '')
  const reset = () => {
    setCategory(initial?.category ?? null)
    setText(initial?.text ?? '')
  }
  const action = useRecordAction<Entry>(async (input) => {
    const result = await call(input)
    if (result.success) {
      reset()
      onOpenChange(false)
    }
    return result
  })
  const trimmed = text.trim()
  const changed = mode === 'add' || category !== initial?.category || trimmed !== initial?.text
  const ready = category !== null && trimmed.length > 0 && changed
  const close = () => {
    reset()
    action.reset()
    onOpenChange(false)
  }
  return { category, setCategory, text, setText, action, trimmed, ready, close }
}

/** Log or edit one sitting incident; the entry is kept on failure. */
export function IncidentDialog(props: Readonly<Props>) {
  const { mode, open, onOpenChange, description, finalFocus, textareaId } = props
  const f = useIncidentForm(props)
  const { category, action } = f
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
          <DialogTitle>{COPY[mode].title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <CategoryPicker value={category} disabled={action.pending} onChange={f.setCategory} />
        <NoteField
          id={textareaId}
          label="What happened"
          text={f.text}
          pending={action.pending}
          onChange={f.setText}
        />
        <FieldError role="alert">{action.error}</FieldError>
        <AttemptFooter
          submitLabel={COPY[mode].submit}
          pending={action.pending}
          ready={f.ready}
          onCancel={f.close}
          onSubmit={() => {
            if (category) void action.run({ category, text: f.trimmed })
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
