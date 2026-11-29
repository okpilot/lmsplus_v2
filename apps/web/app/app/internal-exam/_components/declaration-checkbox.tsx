'use client'

import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import type { SittingMode } from '@/lib/utils/sitting-mode-label'
import { declarationFor } from '../_utils/declaration'

type Props = {
  mode: SittingMode
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled?: boolean
}

export function DeclarationCheckbox({ mode, checked, onCheckedChange, disabled }: Readonly<Props>) {
  return (
    <div className="space-y-stack">
      <ul className="list-disc space-y-1 pl-5 text-body">
        {declarationFor(mode).items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <div className="flex items-center gap-2">
        <Checkbox
          id="internal-exam-declaration"
          data-testid="declaration-checkbox"
          checked={checked}
          disabled={disabled}
          onCheckedChange={(next) => onCheckedChange(next === true)}
        />
        <Label htmlFor="internal-exam-declaration">I have read and accept these conditions.</Label>
      </div>
    </div>
  )
}
