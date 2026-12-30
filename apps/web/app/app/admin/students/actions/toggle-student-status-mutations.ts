import { adminClient } from '@repo/db/admin'
import { revalidatePath } from 'next/cache'
import type { ActionResult } from '@/lib/action-result'
import type { requireAdmin } from '@/lib/auth/require-admin'

const PERMANENT_BAN = '876600h'
const NO_BAN = 'none'
const NOT_FINISHED =
  'The deactivation is not finished. The person may already be blocked. Try again.'
const NOT_REACTIVATED = 'Failed to reactivate student'

type AdminAuth = Awaited<ReturnType<typeof requireAdmin>>

type StatusChange = {
  id: string
  orgId: string
  /** Log-prefix label identifying the calling mutation. */
  context: 'deactivateStudent' | 'reactivateStudent'
  /** ban_duration applied first (the desired end state). */
  ban: string
  /** Set for a deactivation: the client of the admin, who ends the sign-ins of the person. */
  endSignInsWith?: AdminAuth['supabase']
  /** Set for a reactivation: ban_duration restored if the row update fails. */
  rollbackBan?: string
  /** users-row patch (soft-delete set on deactivate, cleared on reactivate). Absent: no change. */
  update?: { deleted_at: string | null; deleted_by: string | null }
  failureMessage: string
}

async function endSignIns({ id, context, endSignInsWith }: StatusChange): Promise<boolean> {
  if (!endSignInsWith) return true
  const { error } = await endSignInsWith.rpc('end_sign_ins', { p_user_id: id })
  if (!error) return true
  console.error(`[${context}] End sign-ins error:`, error.message)
  return false
}

/** A deactivation changes only an active row: the first deactivation stays. */
async function updateRow({ id, orgId, context, update }: StatusChange): Promise<boolean> {
  if (!update) return true
  const { data, error } = update.deleted_at
    ? await adminClient
        .from('users')
        .update(update)
        .eq('id', id)
        .eq('organization_id', orgId)
        .is('deleted_at', null)
        .select('id')
    : await adminClient
        .from('users')
        .update(update)
        .eq('id', id)
        .eq('organization_id', orgId)
        .select('id')
  if (error) console.error(`[${context}] Update error:`, error.message)
  return !error && !!data?.length
}

async function rollBackBan({ id, context, rollbackBan }: StatusChange): Promise<void> {
  if (!rollbackBan) return
  const { error } = await adminClient.auth.admin.updateUserById(id, { ban_duration: rollbackBan })
  if (!error) return
  console.error(
    `[${context}] Rollback failed — user may be in inconsistent state:`,
    id,
    error.message,
  )
}

/**
 * Shared status flip: set the auth ban, end the sign-ins on a deactivation, then write the
 * soft-delete column. The ban comes first, so no new sign-in can start in between. A failed
 * deactivation keeps the ban: each step can run again. A failed reactivation sets the ban again.
 */
async function applyStatusChange(change: StatusChange): Promise<ActionResult> {
  const { id, context, ban, failureMessage } = change
  const { error: banErr } = await adminClient.auth.admin.updateUserById(id, { ban_duration: ban })
  if (banErr) {
    console.error(`[${context}] Ban toggle error:`, banErr.message)
    return { success: false, error: failureMessage }
  }

  if (!(await endSignIns(change)) || !(await updateRow(change))) {
    await rollBackBan(change)
    return { success: false, error: failureMessage }
  }

  revalidatePath('/app/admin/students')
  return { success: true }
}

export function deactivateStudent(id: string, admin: AdminAuth): Promise<ActionResult> {
  return applyStatusChange({
    id,
    orgId: admin.organizationId,
    context: 'deactivateStudent',
    ban: PERMANENT_BAN,
    endSignInsWith: admin.supabase,
    update: { deleted_at: new Date().toISOString(), deleted_by: admin.userId },
    failureMessage: NOT_FINISHED,
  })
}

/** For a person who is already in the wanted state: only the ban changes. */
export function setBan(id: string, orgId: string, deactivate: boolean): Promise<ActionResult> {
  return applyStatusChange({
    id,
    orgId,
    context: deactivate ? 'deactivateStudent' : 'reactivateStudent',
    ban: deactivate ? PERMANENT_BAN : NO_BAN,
    failureMessage: deactivate ? NOT_FINISHED : NOT_REACTIVATED,
  })
}

export function reactivateStudent(id: string, orgId: string): Promise<ActionResult> {
  return applyStatusChange({
    id,
    orgId,
    context: 'reactivateStudent',
    ban: NO_BAN,
    rollbackBan: PERMANENT_BAN,
    update: { deleted_at: null, deleted_by: null },
    failureMessage: NOT_REACTIVATED,
  })
}
