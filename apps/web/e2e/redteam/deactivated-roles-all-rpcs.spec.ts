/**
 * Red Team Spec — Vector SI (#2251): a deactivated student, instructor or admin replays a live
 * access token against every public function through PostgREST.
 *
 * Expected: the request check refuses each call with `sign_in_ended`, before the function runs. The
 * check of each function: packages/db/src/__integration__/definer-caller-refusal.integration.test.ts.
 * CONTROL: the same token before the deactivation, and a new sign-in after the restore, are admitted.
 *
 * The function set comes from the PostgREST OpenAPI root. Arguments are null.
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
    rpcs = await deriveRpcSpecs()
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
        const { error } = await client.rpc(name, Object.fromEntries(params.map((p) => [p, null])))
        if (error?.code !== 'sign_in_ended') admitted.push(`${name}: ${error?.code ?? 'returned'}`)
      }
      expect(admitted).toEqual([])

      // CONTROL: a new sign-in is admitted once the user is active.
      await setDeletedAt(id, null)
      await expectAdmitted(await createAuthenticatedClient(email, PASSWORD), id, role)
    })
  }
})
