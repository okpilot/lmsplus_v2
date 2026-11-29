'use client'

import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { SittingMode } from '@/lib/utils/sitting-mode-label'
import { admitLabel } from '../_utils/admit'
import { admitEntry } from '../actions/admit-entry'

type Props = {
  entryId: string
  sittingId: string
  name: string
  mode: SittingMode
  onError: (message: string | null) => void
}

export function AdmitButton({ entryId, sittingId, name, mode, onError }: Readonly<Props>) {
  const [pending, setPending] = useState(false)
  const inFlight = useRef(false)
  const label = admitLabel(mode)

  async function admit() {
    if (inFlight.current) return
    inFlight.current = true
    setPending(true)
    try {
      const result = await admitEntry({ entryId, sittingId })
      onError(result.success ? null : result.error)
    } catch {
      onError('Service error. Please try again.')
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  return (
    <Button
      type="button"
      size="sm"
      className="h-auto min-h-control-sm whitespace-normal"
      aria-label={`${label}: ${name}`}
      disabled={pending}
      onClick={() => void admit()}
    >
      {label}
    </Button>
  )
}
