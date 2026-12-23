'use client'

import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'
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

type Fields = { name: string; date: string }

/** The typed values. A save callback belongs to an older render; `newest` holds the newest values. */
function useFields() {
  const [fields, setFields] = useState<Fields>({ name: '', date: '' })
  const newest = useRef(fields)

  function edit(part: Partial<Fields>) {
    newest.current = { ...newest.current, ...part }
    setFields(newest.current)
  }

  return { fields, newest, edit }
}

function sameAsTyped({ dateOfBirth, fullName }: Values, { name, date }: Fields): boolean {
  return date === dateOfBirth && (fullName === undefined || name.trim() === fullName)
}

function useConfirmForm(storedName: string | null) {
  const router = useRouter()
  const { fields, newest, edit } = useFields()
  const [hasName, setHasName] = useState(!!storedName)
  // Null: not known. A lost answer can hide a stored date.
  const [savedDate, setSavedDate] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)
  const { state, submit, refuse } = useRetryingSave<Values>(confirmIdentity, onSaved)

  function onSaved(values: Values) {
    setSavedDate(values.dateOfBirth)
    if (values.fullName !== undefined) setHasName(true)
    if (!sameAsTyped(values, newest.current)) return
    setLeaving(true)
    router.replace('/app/dashboard')
  }

  function handleSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    const parsedName = hasName ? null : FullNameSchema.safeParse(fields.name)
    if (parsedName?.error) return refuse(parsedName.error.issues[0]?.message ?? '')
    if (!fields.date) return refuse(DATE_OF_BIRTH_REQUIRED)
    setSavedDate(null)
    submit({ dateOfBirth: fields.date, fullName: parsedName?.data })
  }

  return { fields, edit, state, hasName, unsaved: fields.date !== savedDate, leaving, handleSubmit }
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
          ) : null}
          {form.hasName ? null : (
            <NameField value={form.fields.name} onChange={(value) => form.edit({ name: value })} />
          )}
          <DateOfBirthField
            value={form.fields.date}
            onChange={(date) => form.edit({ date })}
            autoComplete="bday"
            required
          />
          {form.hasName ? (
            <p className="text-caption text-muted-foreground">
              Is your name wrong? You can correct it in Settings after this step.
            </p>
          ) : null}
          <SaveError state={form.state} />
          <SaveStateLine state={form.state} unsaved={form.unsaved} unsavedText="Not saved yet" />
          <LoadingButton
            type="submit"
            loading={form.state.kind === 'saving' || form.leaving}
            loadingText={form.leaving ? 'Opening the app…' : 'Saving…'}
            className="w-full"
          >
            Continue
          </LoadingButton>
        </form>
      </CardContent>
    </Card>
  )
}
