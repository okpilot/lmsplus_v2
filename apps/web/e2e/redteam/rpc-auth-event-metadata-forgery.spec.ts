/**
 * Red Team Spec: text of the caller in the audit log through `record_auth_event` (Vector TX, #2297).
 *
 * TX (input-injection): a student and an admin call `record_auth_event` directly, each with an event
 * that they may record, and send metadata. Expected: the refusal `invalid_input` and no new event.
 * CONTROL: the same call without metadata stores one event, and its metadata is empty.
 *
 * audit_events is append-only: the events of the control calls stay. Each check counts the events of
 * the caller before and after its own call.
 */

import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import {
  ATTACKER_EMAIL,
  ATTACKER_PASSWORD,
  seedRedTeamAdmin,
  seedRedTeamUsers,
} from './helpers/seed-users'

type Client = Awaited<ReturnType<typeof createAuthenticatedClient>>
type Caller = { client: Client; id: string; resourceId: string; eventType: string }

const FORGED: [label: string, metadata: unknown][] = [
  ['a field', { reason: `forged ${randomUUID()}` }],
  ['a nested field', { a: { b: ['forged'] } }],
  ['a field without a value', { reason: null }],
  ['an empty list', []],
  ['a plain text', 'forged'],
  ['a boolean', false],
  ['a field with 200,000 characters', { reason: 'x'.repeat(200_000) }],
]

test.describe('Red Team: metadata of the caller in an auth event (TX)', () => {
  let admin: ReturnType<typeof getAdminClient>
  let callers: Record<'student' | 'admin', Caller>

  test.beforeAll(async () => {
    admin = getAdminClient()
    const { attackerUserId, victimUserId } = await seedRedTeamUsers()
    const staff = await seedRedTeamAdmin()
    callers = {
      student: {
        client: await createAuthenticatedClient(ATTACKER_EMAIL, ATTACKER_PASSWORD),
        id: attackerUserId,
        resourceId: attackerUserId,
        eventType: 'user.password_changed',
      },
      admin: {
        client: await createAuthenticatedClient(staff.email, staff.password),
        id: staff.adminUserId,
        resourceId: victimUserId,
        eventType: 'user.password_reset',
      },
    }
  })

  const record = (caller: Caller, extra: Record<string, unknown> = {}) =>
    caller.client.rpc('record_auth_event', {
      p_event_type: caller.eventType,
      p_resource_id: caller.resourceId,
      ...extra,
    })

  async function eventCount(caller: Caller): Promise<number> {
    const { count, error } = await admin
      .from('audit_events')
      .select('id', { count: 'exact', head: true })
      .eq('actor_id', caller.id)
      .eq('event_type', caller.eventType)
    if (error || count === null) throw new Error(`eventCount: ${error?.message}`)
    return count
  }

  for (const role of ['student', 'admin'] as const) {
    test(`TX: ${role} cannot store text of their own in an auth event`, async () => {
      const caller = callers[role]
      const start = await eventCount(caller)

      const control = await record(caller)
      expect(control.error).toBeNull()
      expect(control.data).toBeNull()
      expect(await eventCount(caller)).toBe(start + 1)
      const { data: stored, error: storedError } = await admin
        .from('audit_events')
        .select('metadata, resource_id')
        .eq('actor_id', caller.id)
        .eq('event_type', caller.eventType)
        .order('created_at', { ascending: false })
        .limit(1)
        .single()
      expect(storedError).toBeNull()
      expect(stored).toEqual({ metadata: {}, resource_id: caller.resourceId })

      for (const [label, metadata] of FORGED) {
        const { data, error } = await record(caller, { p_metadata: metadata })
        expect(error?.message, label).toBe('invalid_input')
        expect(data, label).toBeNull()
      }
      expect(await eventCount(caller)).toBe(start + 1)
    })
  }
})
