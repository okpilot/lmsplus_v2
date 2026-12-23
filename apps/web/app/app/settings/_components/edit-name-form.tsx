'use client'

import { useState } from 'react'
import { SaveError, SaveStateLine } from '@/app/_components/save-state'
import { useRetryingSave } from '@/app/_hooks/use-retrying-save'
import { DateOfBirthField } from '@/components/date-of-birth-field'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LoadingButton } from '@/components/ui/loading-button'
import { DATE_OF_BIRTH_REQUIRED, NOT_SAVED, OwnIdentitySchema } from '@/lib/identity/own-identity'
import { updateOwnIdentity } from '../actions'

type EditNameFormProps = {
  currentName: string | null
  /** Set for a student only. `current` is null until the student has confirmed a date. */
  dateOfBirth?: { current: string | null }
}

type Values = { fullName: string; dateOfBirth?: string }

function useIdentityForm({ currentName, dateOfBirth }: Readonly<EditNameFormProps>) {
  const [name, setName] = useState(currentName ?? '')
  const [date, setDate] = useState(dateOfBirth?.current ?? '')
  // Stays set until the page is left: a sent date can be stored although its answer was lost.
  const [dateTyped, setDateTyped] = useState(false)
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [saved, setSaved] = useState({ name: name.trim(), date })
  const { state, submit, refuse } = useRetryingSave<Values>(updateOwnIdentity, (values) => {
    setSaved((prev) => ({ name: values.fullName, date: values.dateOfBirth ?? prev.date }))
    setUnconfirmed(false)
  })

  function typeDate(value: string) {
    setDate(value)
    setDateTyped(true)
  }

  function handleSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    if (dateOfBirth && !date) return refuse(DATE_OF_BIRTH_REQUIRED)
    const values = dateTyped ? { fullName: name, dateOfBirth: date } : { fullName: name }
    const parsed = OwnIdentitySchema.safeParse(values)
    if (!parsed.success) return refuse(parsed.error.issues[0]?.message ?? NOT_SAVED)
    setUnconfirmed(true)
    submit(parsed.data)
  }

  const unsaved = unconfirmed || name.trim() !== saved.name || date !== saved.date
  return { name, setName, date, typeDate, state, unsaved, handleSubmit }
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
              onChange={form.typeDate}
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
