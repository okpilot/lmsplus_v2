'use client'

import { unstable_rethrow } from 'next/navigation'
import { useState } from 'react'
import { NewPasswordFields } from '@/components/auth/new-password-fields'
import { FieldError } from '@/components/ui/field-error'
import { Link } from '@/components/ui/link'
import { LoadingButton } from '@/components/ui/loading-button'
import { NewPasswordSchema } from '@/lib/auth/new-password-schema'
import { resetOwnPassword } from '../actions'

export function ResetPasswordForm({ minutes }: Readonly<{ minutes: number }>) {
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [showRequestLink, setShowRequestLink] = useState(false)
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)

    const result = NewPasswordSchema.safeParse({ password, confirmPassword })
    if (!result.success) {
      setError(result.error.issues[0]?.message ?? 'Invalid input')
      return
    }

    setLoading(true)
    try {
      const failure = await resetOwnPassword(result.data)
      setError(failure.message)
      setShowRequestLink(failure.isSessionMissing)
    } catch (error) {
      unstable_rethrow(error)
      setError('Unable to update password. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="w-full space-y-4">
      <p className="text-body text-muted-foreground">
        Save your new password within {minutes} minutes after you used your code or link. After
        that, you need a new code.
      </p>

      <NewPasswordFields
        password={password}
        confirmPassword={confirmPassword}
        onPasswordChange={setPassword}
        onConfirmPasswordChange={setConfirmPassword}
      />

      {error && (
        <div className="space-y-stack-sm">
          <FieldError role="alert">{error}</FieldError>
          {showRequestLink && (
            <Link href="/auth/forgot-password" tone="primary" className="text-label">
              Request a new code
            </Link>
          )}
        </div>
      )}

      <LoadingButton type="submit" loading={loading} loadingText="Updating..." className="w-full">
        Update password
      </LoadingButton>

      <p className="text-center text-body">
        <Link href="/" tone="muted">
          Back to login
        </Link>
      </p>
    </form>
  )
}
