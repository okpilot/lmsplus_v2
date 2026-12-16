'use client'

import { type Ref, type RefObject, useEffect, useRef } from 'react'
import { BlockedStartAlert } from '@/app/app/quiz/_components/blocked-start-alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LoadingButton } from '@/components/ui/loading-button'
import type { SittingMode } from '@/lib/utils/sitting-mode-label'
import { CODE_LENGTH, sanitize, useCodeEntryForm } from '../_hooks/use-code-entry-form'
import type { useCodeEntryStart } from '../_hooks/use-code-entry-start'
import type { AvailableInternalExam } from '../queries'
import { Briefing } from './briefing'
import { DeclarationCheckbox } from './declaration-checkbox'

export function focusCodeInput(inputRef: RefObject<HTMLInputElement | null>) {
  return (openType?: string): boolean | HTMLElement => {
    const touch =
      openType === 'touch' ||
      (!openType && window.matchMedia?.('(pointer: coarse)').matches === true)
    if (touch) return inputRef.current?.closest<HTMLElement>('[role="dialog"]') ?? true
    inputRef.current?.focus({ preventScroll: true })
    return false
  }
}

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  row: AvailableInternalExam | null
}

type CodeFieldProps = {
  code: string
  onCodeChange: (code: string) => void
  isPending: boolean
  error: string | null
  blocked: ReturnType<typeof useCodeEntryStart>['blocked']
  inputRef: Ref<HTMLInputElement>
}

function CodeField({
  code,
  onCodeChange,
  isPending,
  error,
  blocked,
  inputRef,
}: Readonly<CodeFieldProps>) {
  const alertRef = useRef<HTMLDivElement>(null)
  const hasOffer = blocked.offer !== null
  useEffect(() => {
    if (!error && !hasOffer) return
    alertRef.current?.scrollIntoView({ block: 'nearest' })
  }, [error, hasOffer])
  return (
    <div className="space-y-2">
      <Label htmlFor="internal-exam-code">Code</Label>
      <Input
        ref={inputRef}
        id="internal-exam-code"
        data-testid="code-input"
        value={code}
        onChange={(e) => onCodeChange(sanitize(e.target.value))}
        disabled={isPending}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        inputMode="text"
        maxLength={CODE_LENGTH}
        placeholder="ABC23XYZ"
        className="tabular-nums tracking-code uppercase"
        aria-invalid={error !== null}
      />
      <div ref={alertRef}>
        <BlockedStartAlert message={error} blocked={blocked} startLabel="exam" />
      </div>
    </div>
  )
}

function ModalFooter({
  pending,
  canStart,
  onCancel,
}: Readonly<{ pending: boolean; canStart: boolean; onCancel: () => void }>) {
  return (
    <DialogFooter className="mx-0 mb-0">
      <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
        Cancel
      </Button>
      <LoadingButton type="submit" disabled={!canStart} loading={pending} loadingText="Starting…">
        Start exam
      </LoadingButton>
    </DialogFooter>
  )
}

function ModalHeader({ row }: Readonly<{ row: AvailableInternalExam }>) {
  return (
    <DialogHeader className="p-dialog-pad pb-0">
      <DialogTitle>Enter internal exam code</DialogTitle>
      <DialogDescription>
        {row.subjectShort ? `${row.subjectShort} — ` : ''}
        {row.subjectName}. Paste or type the {CODE_LENGTH}-character code provided by your
        administrator.
      </DialogDescription>
    </DialogHeader>
  )
}

function ModalBody({
  row,
  mode,
  accepted,
  onAcceptedChange,
  pending,
  field,
}: Readonly<{
  row: AvailableInternalExam
  mode: SittingMode | null
  accepted: boolean
  onAcceptedChange: (next: boolean) => void
  pending: boolean
  field: React.ReactNode
}>) {
  return (
    <div className="min-h-0 flex-1 space-y-stack overflow-y-auto p-dialog-pad">
      <Briefing row={row} />
      {mode && (
        <DeclarationCheckbox
          mode={mode}
          checked={accepted}
          onCheckedChange={onAcceptedChange}
          disabled={pending}
        />
      )}
      {field}
    </div>
  )
}

function CodeEntryForm({
  row,
  form,
  inputRef,
}: Readonly<{
  row: AvailableInternalExam
  form: ReturnType<typeof useCodeEntryForm>
  inputRef: Ref<HTMLInputElement>
}>) {
  const field = (
    <CodeField
      code={form.code}
      onCodeChange={form.handleCodeChange}
      isPending={form.isPending}
      error={form.error}
      blocked={form.blocked}
      inputRef={inputRef}
    />
  )
  return (
    <form
      onSubmit={form.handleSubmit}
      className="flex min-h-0 flex-1 flex-col"
      data-testid="code-entry-form"
      noValidate
    >
      <ModalBody
        row={row}
        mode={form.mode}
        accepted={form.accepted}
        onAcceptedChange={form.handleAcceptedChange}
        pending={form.isPending}
        field={field}
      />
      <ModalFooter
        pending={form.isPending}
        canStart={form.canStart}
        onCancel={() => form.handleClose(false)}
      />
    </form>
  )
}

function CodeEntryDialog({
  open,
  onOpenChange,
  row,
}: Readonly<Props & { row: AvailableInternalExam }>) {
  const form = useCodeEntryForm(row, onOpenChange)
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <Dialog open={open} onOpenChange={form.handleClose}>
      <DialogContent
        initialFocus={focusCodeInput(inputRef)}
        className="flex max-h-(--dialog-max-h) flex-col gap-0 overflow-hidden p-0 sm:max-w-dialog-wide"
      >
        <ModalHeader row={row} />
        <CodeEntryForm row={row} form={form} inputRef={inputRef} />
      </DialogContent>
    </Dialog>
  )
}

export function CodeEntryModal({ open, onOpenChange, row }: Readonly<Props>) {
  if (!row) return null
  return <CodeEntryDialog key={row.id} open={open} onOpenChange={onOpenChange} row={row} />
}
