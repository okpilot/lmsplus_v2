/**
 * Red Team Vector PN: get_admin_dashboard_students (latest body mig 20261130000870) called by a
 * soft-deleted admin holding a still-valid JWT must raise `forbidden` with null data.
 * Control: the same token returns the org roster including the seeded students before the soft-delete.
 * Dedicated throwaway admin: revived in beforeAll, left soft-deleted by afterAll.
 */

import { expect, test } from '@playwright/test'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { getEgmontOrgId, upsertUser } from './helpers/seed-core'
import {
  E2E_REDTEAM_PN_SOFTDEL_ADMIN_EMAIL,
  E2E_REDTEAM_PN_SOFTDEL_ADMIN_PASSWORD,
} from './helpers/seed-markers'
import { seedRedTeamUsers } from './helpers/seed-users'

const RPC = 'get_admin_dashboard_students'
const args = { p_limit: 1000, p_offset: 0 }
const activeArgs = { ...args, p_status: 'active' }

type Client = Awaited<ReturnType<typeof createAuthenticatedClient>>

test.describe('Red Team: get_admin_dashboard_students soft-deleted admin (Vector PN)', () => {
  let admin: ReturnType<typeof getAdminClient>
  let softDelAdminId: string
  let softDelAdminClient: Client
  let seededIds: string[] = []

  test.beforeAll(async () => {
    admin = getAdminClient()
    const { victimUserId, attackerUserId } = await seedRedTeamUsers()
    seededIds = [victimUserId, attackerUserId]
    softDelAdminId = await upsertUser(
      admin,
      E2E_REDTEAM_PN_SOFTDEL_ADMIN_EMAIL,
      E2E_REDTEAM_PN_SOFTDEL_ADMIN_PASSWORD,
      await getEgmontOrgId(admin),
      'admin',
    )
    const { data, error } = await admin
      .from('users')
      .update({ deleted_at: null })
      .eq('id', softDelAdminId)
      .select('id')
    if (error) throw new Error(`beforeAll revive throwaway admin: ${error.message}`)
    if (!data?.length) throw new Error('beforeAll revive throwaway admin: no row updated')
    softDelAdminClient = await createAuthenticatedClient(
      E2E_REDTEAM_PN_SOFTDEL_ADMIN_EMAIL,
      E2E_REDTEAM_PN_SOFTDEL_ADMIN_PASSWORD,
    )
  })

  test.afterAll(async () => {
    if (!softDelAdminId) return
    const { data, error } = await admin
      .from('users')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', softDelAdminId)
      .select('id')
    if (error) throw new Error(`afterAll soft-delete throwaway admin: ${error.message}`)
    if (!data?.length) throw new Error('afterAll soft-delete throwaway admin: no row updated')
  })

  test('PN: a soft-deleted admin with a still-valid JWT is forbidden', async () => {
    const pre = await softDelAdminClient.rpc(RPC, activeArgs)
    expect(pre.error).toBeNull()
    expect(Array.isArray(pre.data)).toBe(true)
    const rows = pre.data as Record<string, unknown>[]
    for (const id of seededIds) {
      const row = rows.find((r) => r.id === id)
      expect(row).toBeDefined()
      expect(row).toEqual(
        expect.objectContaining({
          id,
          email: expect.any(String),
          session_count: expect.any(Number),
          mastery: expect.any(Number),
          total_count: expect.any(Number),
        }),
      )
      const avg = row?.avg_score
      expect(avg === null || typeof avg === 'number').toBe(true)
      const fullName = row?.full_name
      const lastActive = row?.last_active_at
      expect(fullName === null || typeof fullName === 'string').toBe(true)
      expect(
        lastActive === null ||
          (typeof lastActive === 'string' && !Number.isNaN(Date.parse(lastActive))),
      ).toBe(true)
      expect(row?.deleted_at).toBeNull()
    }

    let post: { data: unknown; message: string } | null = null
    let finalDeleteError: string | null = null
    try {
      const { data: del, error: delErr } = await admin
        .from('users')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', softDelAdminId)
        .is('deleted_at', null)
        .select('id')
      expect(delErr).toBeNull()
      expect(del?.length).toBe(1)
      const r = await softDelAdminClient.rpc(RPC, args)
      post = { data: r.data, message: r.error?.message ?? '' }
    } finally {
      const { data, error } = await admin
        .from('users')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', softDelAdminId)
        .select('id')
      if (error) finalDeleteError = error.message
      else if (!data?.length) finalDeleteError = 'soft-delete matched no rows'
    }
    expect(post).not.toBeNull()
    expect(post?.message).toMatch(/forbidden/i)
    expect(post?.data).toBeNull()
    expect(finalDeleteError).toBeNull()
  })
})
