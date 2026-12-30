'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth/require-admin'
import { sendEmail } from '@/lib/email/resend'
import { buildCodeEmail, sittingOf } from '../_code-email'
import { getInternalExamCodeForEmail } from '../email-queries'
import {
  type SittingEmailRefusal,
  sittingEmailRefusal,
} from '../sittings/_utils/sitting-email-gate'
import { revalidateSitting } from '../sittings/actions/sitting-action-result'

const SendCodeEmailSchema = z.object({ codeId: z.uuid() })

// error is a closed set of admin-facing domain strings (safe to display directly,
// e.g. via toast). Keeping it a literal union — not `string` — prevents a future
// change from silently leaking an internal/third-party message to the client.
export type SendCodeEmailResult =
  | { success: true; emailedAt: string }
  | {
      success: false
      error:
        | 'Invalid input'
        | 'Code not found'
        | 'Code is no longer active'
        | SittingEmailRefusal
        | 'Failed to send email'
    }

export async function sendInternalExamCodeEmail(input: unknown): Promise<SendCodeEmailResult> {
  const parsed = SendCodeEmailSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: 'Invalid input' }

  const { supabase } = await requireAdmin()

  const payload = await getInternalExamCodeForEmail(parsed.data.codeId)
  if (!payload) return { success: false, error: 'Code not found' }

  const sitting = sittingOf(payload)
  if (payload.sittingEntryId !== null && !sitting)
    return { success: false, error: 'Code not found' }
  const refusal = sitting && sittingEmailRefusal(sitting.status, sitting.scheduledAt)
  if (refusal) return { success: false, error: refusal }

  const isExpired = new Date(payload.expiresAt).getTime() <= Date.now()
  if (payload.consumedAt || payload.voidedAt || isExpired) {
    return { success: false, error: 'Code is no longer active' }
  }

  // Fail fast on a misconfigured base URL rather than emailing a broken link
  // (NEXT_PUBLIC_APP_URL is always set in a correctly-configured env).
  if (!process.env.NEXT_PUBLIC_APP_URL) {
    console.error('[sendInternalExamCodeEmail] NEXT_PUBLIC_APP_URL is not set')
    return { success: false, error: 'Failed to send email' }
  }
  const examUrl = `${process.env.NEXT_PUBLIC_APP_URL}/app/internal-exam`
  const { subject, html, text } = buildCodeEmail(payload, sitting, examUrl)

  const sent = await sendEmail({ to: payload.studentEmail, subject, html, text })
  if (!sent.ok) {
    console.error('[sendInternalExamCodeEmail] send failed:', sent.error)
    return { success: false, error: 'Failed to send email' }
  }
  const emailedAt = new Date().toISOString()

  // Best-effort audit via the admin's user-context client (auth.uid() = admin),
  // not adminClient. The email is already sent, so a failed audit is logged, not surfaced.
  const { error: auditErr } = await supabase.rpc('record_internal_exam_code_emailed', {
    p_code_id: parsed.data.codeId,
  })
  if (auditErr) {
    // Best-effort: the email is already sent, so this stays a success. The RPC is
    // the only emailed_at writer; on its failure we deliberately SKIP the
    // revalidate below — revalidating would re-render the row from a DB where
    // emailed_at is still NULL, flashing "Send email" over the client's "Sent"
    // indicator and inviting a duplicate send. The client keeps the time in this
    // answer; emailed_at simply under-reports until the next send
    // (never over-reports — the RPC is the sole writer).
    console.error('[sendInternalExamCodeEmail] Audit event failed:', auditErr.message)
    return { success: true, emailedAt }
  }

  if (payload.sittingId) revalidateSitting(payload.sittingId)
  else revalidatePath('/app/admin/internal-exams')
  return { success: true, emailedAt }
}
