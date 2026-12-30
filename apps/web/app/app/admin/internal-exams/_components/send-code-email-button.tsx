'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { LoadingButton } from '@/components/ui/loading-button'
import { sendInternalExamCodeEmail } from '../actions/send-code-email'
import { CodeSentAt } from './code-sent-at'

type Props = Readonly<{ codeId: string; emailedAt: string | null; disabled?: boolean }>

export function SendCodeEmailButton({ codeId, emailedAt, disabled = false }: Readonly<Props>) {
  // The time in the answer shows only until revalidation brings the `emailedAt` prop of the row.
  const [answeredAt, setAnsweredAt] = useState<string | null>(null)
  const [isSending, startSending] = useTransition()
  const sentAt = emailedAt ?? answeredAt

  function handleSend() {
    startSending(async () => {
      try {
        const result = await sendInternalExamCodeEmail({ codeId })
        if (result.success) {
          setAnsweredAt(result.emailedAt)
          toast.success('Code emailed to student')
        } else {
          toast.error(result.error)
        }
      } catch {
        toast.error('Failed to send email')
      }
    })
  }

  return (
    <div className="flex flex-col gap-1">
      <LoadingButton
        variant="outline"
        size="sm"
        loading={isSending}
        disabled={disabled}
        loadingText="Sending…"
        onClick={handleSend}
      >
        {sentAt ? 'Resend' : 'Send email'}
      </LoadingButton>
      {sentAt && <CodeSentAt sentAt={sentAt} />}
    </div>
  )
}
