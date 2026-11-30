import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  cleanupTestData,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  signInAs,
} from '@/lib/integration-support/harness'
import { getIncidents } from './incidents-query'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const email = (t: string) => `int-iq-${t}-${suffix}@test.local`
const INC_T = 'exam_sitting_incidents'
const MIN = 60_000

let orgId: string
const userIds: string[] = []
const id = {} as Record<'adm' | 'insA' | 'insB' | 'stu', string>
const names = { adm: `Adm ${suffix}`, insA: `InsA ${suffix}`, insB: `InsB ${suffix}` }

async function sitting(): Promise<string> {
  const r = await admin
    .from('exam_sittings')
    .insert({
      organization_id: orgId,
      scheduled_at: new Date().toISOString(),
      mode: 'remote',
      invigilator_id: id.insA,
      created_by: id.adm,
    })
    .select('id')
    .single()
  if (r.error || !r.data) throw new Error(`sitting: ${r.error?.message}`)
  return r.data.id as string
}

type Seed = {
  category?: string
  text: string
  authorId?: string
  ageMin: number
  edited?: boolean
  deleted?: boolean
}

async function seed(sid: string, rows: Seed[]) {
  const now = Date.now()
  const r = await admin.from(INC_T).insert(
    rows.map((s) => ({
      organization_id: orgId,
      sitting_id: sid,
      category: s.category ?? 'other',
      incident_text: s.text,
      author_id: s.authorId ?? id.insA,
      created_at: new Date(now - s.ageMin * MIN).toISOString(),
      ...(s.edited ? { edited_by: id.insB, edited_at: new Date(now).toISOString() } : {}),
      ...(s.deleted ? { deleted_by: id.insA, deleted_at: new Date(now).toISOString() } : {}),
    })),
  )
  if (r.error) throw new Error(`incidents: ${r.error.message}`)
}

describe('getIncidents (app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `int-iq ${suffix}`, slug: `int-iq-${suffix}` })
    const mk = async (t: keyof typeof id, role: 'admin' | 'instructor' | 'student') => {
      id[t] = await createTestUser({
        admin,
        orgId,
        email: email(t),
        password,
        role,
        ...(t === 'stu' ? {} : { fullName: names[t] }),
      })
      userIds.push(id[t])
    }
    await mk('adm', 'admin')
    await mk('insA', 'instructor')
    await mk('insB', 'instructor')
    await mk('stu', 'student')
  })

  afterAll(async () => {
    await admin.from(INC_T).delete().eq('organization_id', orgId)
    await cleanupTestData({ admin, orgId, userIds })
  })

  it('maps rows, orders newest first, hides soft-deleted, counts live rows', async () => {
    const sid = await sitting()
    await seed(sid, [
      { category: 'technical', text: 'older', ageMin: 30 },
      { category: 'disturbance', text: 'newest', ageMin: 1, authorId: id.adm },
      { category: 'other', text: 'edited one', ageMin: 10, edited: true },
      { text: 'gone', ageMin: 5, deleted: true },
    ])
    await signInAs(email('insA'), password)
    const res = await getIncidents(sid)
    expect(res.totalCount).toBe(3)
    expect(res.rows.map((r) => r.text)).toEqual(['newest', 'edited one', 'older'])
    expect(res.rows[0]).toMatchObject({
      category: 'disturbance',
      authorId: id.adm,
      authorName: names.adm,
      editedAt: null,
      editedByName: null,
    })
    expect(res.rows[1]).toMatchObject({
      category: 'other',
      authorId: id.insA,
      authorName: names.insA,
      editedByName: names.insB,
    })
    expect(res.rows[1]?.editedAt).not.toBeNull()
    expect(res.rows[2]).toMatchObject({ category: 'technical', editedAt: null })
  })

  it('caps rows at 50 while totalCount counts all live rows', async () => {
    const sid = await sitting()
    await seed(
      sid,
      Array.from({ length: 52 }, (_, i) => ({ text: `inc ${i}`, ageMin: i + 1 })),
    )
    await signInAs(email('insA'), password)
    const res = await getIncidents(sid)
    expect(res.rows).toHaveLength(50)
    expect(res.totalCount).toBe(52)
    expect(res.rows[0]?.text).toBe('inc 0')
  })

  it('returns an empty log for a sitting with none', async () => {
    const sid = await sitting()
    await signInAs(email('insA'), password)
    await expect(getIncidents(sid)).resolves.toEqual({ rows: [], totalCount: 0 })
  })

  it('responds not-found to an instructor who does not invigilate the sitting', async () => {
    const sid = await sitting()
    await seed(sid, [{ text: 'secret', ageMin: 1 }])
    await signInAs(email('insB'), password)
    await expect(getIncidents(sid)).rejects.toThrow('NEXT_NOT_FOUND')
  })
})
