'use client'

import { Button } from '@/components/ui/button'
import type { SittingMode } from '@/lib/utils/sitting-mode-label'
import { useAdmitEntry } from '../_hooks/use-admit-entry'
import { admitLabel, admitSubject } from '../_utils/admit'

type Props = {
  entryId: string
  sittingId: string
  name: string
  subjectShort: string
  mode: SittingMode
  onError: (message: string | null) => void
}

export function AdmitButton({
  entryId,
  sittingId,
  name,
  subjectShort,
  mode,
  onError,
}: Readonly<Props>) {
  const { pending, admit } = useAdmitEntry({ entryId, sittingId, onError })
  const label = admitLabel(mode)
  return (
    <Button
      type="button"
      size="sm"
      className="h-auto min-h-control-sm whitespace-normal"
      aria-label={`${label}: ${admitSubject(name, subjectShort)}`}
      disabled={pending}
      onClick={() => void admit()}
    >
      {label}
    </Button>
  )
}
