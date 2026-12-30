'use client'

import { MIN_DATE_OF_BIRTH } from '@repo/db/schema'
import type { Ref } from 'react'
import { FieldError } from '@/components/ui/field-error'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useServerToday } from '@/lib/server-clock'

type Props = {
  value: string
  onChange: (value: string) => void
  required: boolean
  disabled?: boolean
  /** Only for the field of the person who types the own date. */
  autoComplete?: 'bday'
  ref?: Ref<HTMLInputElement>
  error?: string | null
}

export function DateOfBirthField({ value, onChange, error, ...input }: Readonly<Props>) {
  const today = useServerToday()
  return (
    <div className="grid gap-2">
      <Label htmlFor="dateOfBirth">Date of birth</Label>
      <Input
        id="dateOfBirth"
        type="date"
        min={MIN_DATE_OF_BIRTH}
        max={today ?? undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'dateOfBirth-error' : undefined}
        {...input}
      />
      <FieldError id="dateOfBirth-error" role="alert">
        {error}
      </FieldError>
    </div>
  )
}
