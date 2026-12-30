'use client'

import { useState } from 'react'
import { SaveError, SaveStateLine } from '@/app/_components/save-state'
import { useRetryingSave } from '@/app/_hooks/use-retrying-save'
import { DateOfBirthField } from '@/components/date-of-birth-field'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LoadingButton } from '@/components/ui/loading-button'
import {
  DATE_OF_BIRTH_REQUIRED,
  NOT_SAVED,
  ownIdentityFormSchema,
} from '@/lib/identity/own-identity'
import { useServerToday } from '@/lib/server-clock'
import { updateOwnIdentity } from '../actions'

type EditNameFormProps = {
  currentName: string | null
  /** Set for a student only. `current` is null until the student has confirmed a date. */
  dateOfBirth?: { current: string | null }
}

type Values = { fullName?: string; dateOfBirth?: string }

function useIdentityForm({ currentName, dateOfBirth }: Readonly<EditNameFormProps>) {
  const [name, setName] = useState(currentName ?? '')
  const today = useServerToday(dateOfBirth !== undefined)
  const [date, setDate] = useState(dateOfBirth?.current ?? '')
  // A sent field has no saved value until a success answer: a lost answer can hide a stored value.
  const [saved, setSaved] = useState<Values>({ fullName: name.trim(), dateOfBirth: date })
  const { state, submit, refuse } = useRetryingSave<Values>(updateOwnIdentity, (values) =>
    setSaved((prev) => ({ ...prev, ...values })),
  )

  const changed: Values = {
    ...(name.trim() === saved.fullName ? {} : { fullName: name }),
    ...(date === saved.dateOfBirth ? {} : { dateOfBirth: date }),
  }

  function handleSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    if (dateOfBirth && !date) return refuse(DATE_OF_BIRTH_REQUIRED)
    const parsed = ownIdentityFormSchema(today).safeParse(changed)
    if (!parsed.success) return refuse(parsed.error.issues[0]?.message ?? NOT_SAVED)
    setSaved((prev) => ({
      fullName: 'fullName' in changed ? undefined : prev.fullName,
      dateOfBirth: 'dateOfBirth' in changed ? undefined : prev.dateOfBirth,
    }))
    void submit(parsed.data)
  }

  const unsaved = Object.keys(changed).length > 0
  return { name, setName, date, setDate, state, unsaved, handleSubmit }
}

export function EditNameForm(props: Readonly<EditNameFormProps>) {
  const form = useIdentityForm(props)

  return (
    <Card>
      <CardHeader>
        <CardTitle>{props.dateOfBirth ? 'Name and date of birth' : 'Display Name'}</CardTitle>
      </CardHeader>
      <CardContent>
        <form noValidate onSubmit={form.handleSubmit} className="max-w-field space-y-4">
          <div className="space-y-2">
            <Label htmlFor="fullName">Full name</Label>
            <Input
              id="fullName"
              value={form.name}
              onChange={(e) => form.setName(e.target.value)}
              placeholder="Your full name"
              autoComplete="name"
              maxLength={200}
              required
            />
          </div>
          {props.dateOfBirth ? (
            <DateOfBirthField
              value={form.date}
              onChange={form.setDate}
              autoComplete="bday"
              required
            />
          ) : null}
          <SaveError state={form.state} />
          <SaveStateLine id="identity-save-state" state={form.state} unsaved={form.unsaved} />
          <LoadingButton
            type="submit"
            loading={form.state.kind === 'saving'}
            loadingText="Saving…"
            disabled={!form.unsaved}
            aria-describedby="identity-save-state"
          >
            Save
          </LoadingButton>
        </form>
      </CardContent>
    </Card>
  )
}
