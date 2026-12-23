'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { SaveError, SaveStateLine } from '@/app/_components/save-state'
import { useRetryingSave } from '@/app/_hooks/use-retrying-save'
import { DateOfBirthField } from '@/components/date-of-birth-field'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Heading } from '@/components/ui/heading'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LoadingButton } from '@/components/ui/loading-button'
import { DATE_OF_BIRTH_REQUIRED, FullNameSchema } from '@/lib/identity/own-identity'
import { confirmIdentity } from '../actions/confirm-identity'

type Values = { dateOfBirth: string; fullName?: string }

function useConfirmForm(storedName: string | null) {
  const router = useRouter()
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const { state, submit, refuse } = useRetryingSave<Values>(confirmIdentity, () => {
    router.replace('/app/dashboard')
  })

  function handleSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    const parsedName = storedName ? null : FullNameSchema.safeParse(name)
    if (parsedName?.error) return refuse(parsedName.error.issues[0]?.message ?? '')
    if (!date) return refuse(DATE_OF_BIRTH_REQUIRED)
    submit({ dateOfBirth: date, fullName: parsedName?.data })
  }

  return { name, setName, date, setDate, state, handleSubmit }
}

function NameField({
  value,
  onChange,
}: Readonly<{ value: string; onChange: (value: string) => void }>) {
  return (
    <div className="grid gap-2">
      <Label htmlFor="fullName">Full name</Label>
      <Input
        id="fullName"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="name"
        maxLength={200}
        required
      />
    </div>
  )
}

/** The identity step. `name` is the stored name; null shows a field for it. */
export function IdentityForm({ name }: Readonly<{ name: string | null }>) {
  const form = useConfirmForm(name)
  const saved = form.state.kind === 'saved'

  return (
    <Card>
      <CardHeader>
        <Heading level={1}>Confirm your identity</Heading>
        <p className="text-body text-muted-foreground">
          Type your date of birth to confirm who you are.
        </p>
      </CardHeader>
      <CardContent>
        <form noValidate onSubmit={form.handleSubmit} className="space-y-4">
          {name ? (
            <p className="text-body">
              Your name: <span className="text-label-strong">{name}</span>
            </p>
          ) : (
            <NameField value={form.name} onChange={form.setName} />
          )}
          <DateOfBirthField
            value={form.date}
            onChange={form.setDate}
            autoComplete="bday"
            required
          />
          {name ? (
            <p className="text-caption text-muted-foreground">
              Is your name wrong? You can correct it in Settings after this step.
            </p>
          ) : null}
          <SaveError state={form.state} />
          <SaveStateLine state={form.state} unsaved={!saved} unsavedText="Not saved yet" />
          <LoadingButton
            type="submit"
            loading={form.state.kind === 'saving' || saved}
            loadingText={saved ? 'Opening the app…' : 'Saving…'}
            className="w-full"
          >
            Continue
          </LoadingButton>
        </form>
      </CardContent>
    </Card>
  )
}
