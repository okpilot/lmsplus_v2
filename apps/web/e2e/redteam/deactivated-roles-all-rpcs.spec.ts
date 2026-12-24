/**
 * Red Team Spec — Vector SI (#2251): a deactivated student, instructor or admin replays a live
 * access token against every public function through PostgREST.
 *
 * Expected: each function raises a caller refusal, or `authenticated` has no EXECUTE on it.
 * The probe excludes the functions in NO_REFUSAL. They are SECURITY INVOKER, or, for is_admin,
 * answer false.
 * CONTROL: the same tokens, before the deactivation and after the restore, are admitted.
 *
 * The function set comes from the PostgREST OpenAPI root. Arguments are null unless argsFor names them.
 * Only `users.deleted_at` is set, with no Auth ban, so the function's own check is what refuses.
 *
 * Hermetic: dedicated throwaway users; afterEach leaves each one deactivated.
 */

import { expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { deriveRpcSpecs, type RpcSpec } from './helpers/rpc-specs'
import { getEgmontOrgId, upsertUser } from './helpers/seed-core'

const MARKER = 'redteam-deact-all-rpcs'
const PASSWORD = `${MARKER}-2026!`
const ROLES = ['student', 'instructor', 'admin'] as const
const DEVICE = '11111111-1111-4111-8111-111111111111'

/** Whole messages. `user_not_found` is not one: it is the token for a missing target user. */
const REFUSALS = [
  'user_not_found_or_inactive',
  'user not found or inactive',
  'User not found',
  'admin_not_found',
  'not_admin',
  'not_staff',
  'forbidden',
]

const NO_REFUSAL = [
  '_filtered_question_pool',
  'dialog_fill_blanks_delimiter_free',
  'get_discovery_counts',
  'get_filtered_question_counts',
  'get_identity_step',
  'get_question_counts',
  'get_random_question_ids',
  'get_student_last_practiced',
  'get_student_mastery_stats',
  'get_student_streak',
  'is_admin',
  'is_valid_diagram_config',
  'is_valid_ordering_items',
  'normalize_answer',
  'ordering_item_id',
]

/** Real values for functions that check their input before the caller. */
const argsFor = (userId: string): Record<string, Record<string, string>> => ({
  claim_quiz_session: { p_device_id: DEVICE },
  resume_saved_quiz: { p_device_id: DEVICE },
  get_daily_activity: { p_student_id: userId },
  get_subject_scores: { p_student_id: userId },
  start_quiz_session: { p_mode: 'smart_review' },
})

test.describe('Red Team: deactivated roles against every public function (SI)', () => {
  let admin: ReturnType<typeof getAdminClient>
  let orgId: string
  let rpcs: RpcSpec[]
  let userId: string | null = null

  async function setDeletedAt(id: string, deletedAt: string | null) {
    const { data, error } = await admin
      .from('users')
      .update({ deleted_at: deletedAt })
      .eq('id', id)
      .select('id')
    if (error || !data?.length) throw new Error(`update user: ${error?.message ?? '0 rows'}`)
  }

  async function expectAdmitted(client: SupabaseClient, id: string, role: string) {
    const isAdmin = await client.rpc('is_admin')
    expect(isAdmin.error, `${role} is_admin`).toBeNull()
    expect(isAdmin.data, `${role} is_admin`).toBe(role === 'admin')
    const scores = await client.rpc('get_subject_scores', { p_student_id: id })
    expect(scores.error, `${role} get_subject_scores`).toBeNull()
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    orgId = await getEgmontOrgId(admin)
    rpcs = (await deriveRpcSpecs()).filter(({ name }) => !NO_REFUSAL.includes(name))
    expect(rpcs.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        'finish_quiz_session',
        'get_report_answer_keys',
        'void_sitting_code',
      ]),
    )
  })

  test.afterEach(async () => {
    const id = userId
    userId = null
    if (id) await setDeletedAt(id, new Date().toISOString())
  })

  for (const role of ROLES) {
    test(`a deactivated ${role} with a live token is refused by every function`, async () => {
      const email = `${MARKER}-${role}@lmsplus.local`
      const id = await upsertUser(admin, email, PASSWORD, orgId, role)
      userId = id
      await setDeletedAt(id, null)
      const client = await createAuthenticatedClient(email, PASSWORD)
      await expectAdmitted(client, id, role)

      await setDeletedAt(id, new Date().toISOString())
      const admitted: string[] = []
      for (const { name, params } of rpcs) {
        const args = {
          ...Object.fromEntries(params.map((p) => [p, null])),
          ...argsFor(id)[name],
        }
        const { error } = await client.rpc(name, args)
        const noExecute =
          error?.code === '42501' && error.message === `permission denied for function ${name}`
        if (!error || !(noExecute || REFUSALS.includes(error.message))) {
          admitted.push(`${name}: ${error ? `${error.code} ${error.message}` : 'returned'}`)
        }
      }
      expect(admitted).toEqual([])
      const isAdmin = await client.rpc('is_admin')
      expect(isAdmin.error).toBeNull()
      expect(isAdmin.data).toBe(false)

      // CONTROL: the same token is admitted again once the user is active.
      await setDeletedAt(id, null)
      await expectAdmitted(client, id, role)
    })
  }
})
