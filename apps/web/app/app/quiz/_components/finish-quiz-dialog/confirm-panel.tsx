'use client'

import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

type ConfirmPanelProps = {
  message: string
  confirmLabel: string
  onConfirm: () => void
  onCancel: () => void
  /** True while ANY action runs — disables both buttons. */
  submitting: boolean
  /** True only while THIS panel's own action runs — drives aria-busy. */
  busy: boolean
  /** Id of the text that says why the action is not available. Set only while it is not. */
  unavailableId?: string
  variant: 'warning' | 'destructive'
}

const focusOnMount = (node: HTMLButtonElement | null) => node?.focus()

export function ConfirmPanel({
  message,
  confirmLabel,
  onConfirm,
  onCancel,
  submitting,
  busy,
  unavailableId,
  variant,
}: Readonly<ConfirmPanelProps>) {
  const isWarn = variant === 'warning'
  return (
    <Alert tone={isWarn ? 'caution' : 'danger'} className="mt-4">
      <AlertTitle role="alert">{message}</AlertTitle>
      <div className="mt-3 flex gap-2">
        <Button
          type="button"
          variant={isWarn ? 'caution' : 'destructive'}
          onClick={onConfirm}
          disabled={submitting || !!unavailableId}
          focusableWhenDisabled={!!unavailableId}
          aria-describedby={unavailableId}
          className="aria-disabled:opacity-disabled"
          aria-busy={busy || undefined}
        >
          {confirmLabel}
        </Button>
        <Button
          ref={focusOnMount}
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={submitting}
        >
          {isWarn ? 'Go back' : 'Cancel'}
        </Button>
      </div>
    </Alert>
  )
}
