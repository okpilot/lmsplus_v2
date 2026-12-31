import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupReferenceData, cleanupTestData, clearActiveSessions } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { seedQuestions, seedReferenceData } from './seed'
import {
  createTestOrg,
  createTestUser,
  getAdminClient,
  getAnonClient,
  getAuthenticatedClient,
} from './setup'

/** #2397: the database gives data only to a sign-in with a password. */

const PASSWORD = 'test-pass-123'
const BUCKET = 'question-images'
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)
const ENDED = { status: 401, error: { code: 'sign_in_ended', message: 'not_authenticated' } }

const suffix = `${fixtureSuffix()}-sm`
const admin = getAdminClient()
const email = (who: string) => `method-${who}-${suffix}@test.local`

let orgId: string
let adminId: string
let studentId: string
let refs: Awaited<ReturnType<typeof seedReferenceData>>

/** The sign-in methods that the access token of this client names. */
async function methods(client: SupabaseClient): Promise<string[]> {
  const { data, error } = await client.auth.getSession()
  if (error || !data.session) throw new Error(`session: ${error?.message ?? 'none'}`)
  const payload = data.session.access_token.split('.')[1] ?? ''
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString())
  return (claims.amr ?? []).map((entry: { method: string }) => entry.method)
}

const signInByPassword = (who: string) =>
  getAuthenticatedClient({ email: email(who), password: PASSWORD })

/** A sign-in with the code of a recovery e-mail, with no password. */
async function signInByCode(who: string): Promise<SupabaseClient> {
  const { data, error } = await admin.auth.admin.generateLink({
    type: 'recovery',
    email: email(who),
  })
  if (error) throw new Error(`generateLink: ${error.message}`)
  const client = getAnonClient()
  const verified = await client.auth.verifyOtp({
    email: email(who),
    token: data.properties.email_otp,
    type: 'recovery',
  })
  if (verified.error) throw new Error(`verifyOtp: ${verified.error.message}`)
  // Without this, a refusal below could come from a sign-in that never happened.
  const used = await methods(client)
  if (used.length === 0 || used.includes('password')) throw new Error(`methods: ${used.join()}`)
  return client
}

async function renew(client: SupabaseClient) {
  const { error } = await client.auth.refreshSession()
  if (error) throw new Error(`refresh: ${error.message}`)
  return client
}

const readOwnRow = (client: SupabaseClient) =>
  client
    .from('users')
    .select('id, organizations!users_organization_id_fkey(id)')
    .eq('id', studentId)

const recordPasswordReset = (client: SupabaseClient) =>
  client.rpc('record_auth_event', {
    p_event_type: 'user.password_reset',
    p_resource_id: studentId,
  })

const startStudy = (client: SupabaseClient) =>
  client.rpc('start_discovery', {
    p_subject_id: refs.subjectId,
    p_topic_ids: null,
    p_subtopic_ids: null,
    p_count: 1,
    p_filters: [],
    p_calc_mode: 'all',
    p_has_image: 'all',
  })

/** The events of the administrator and the study attempts of the student. */
async function written() {
  const events = await admin
    .from('audit_events')
    .select('id', { count: 'exact', head: true })
    .eq('actor_id', adminId)
  const sessions = await admin
    .from('quiz_sessions')
    .select('id', { count: 'exact', head: true })
    .eq('student_id', studentId)
  if (events.error || sessions.error) {
    throw new Error(`written: ${events.error?.message ?? sessions.error?.message}`)
  }
  return { events: events.count, sessions: sessions.count }
}

beforeAll(async () => {
  orgId = await createTestOrg({ admin, name: `method ${suffix}`, slug: `method-${suffix}` })
  const person = (who: string, role: 'admin' | 'student') =>
    createTestUser({ admin, orgId, email: email(who), password: PASSWORD, role })
  adminId = await person('admin', 'admin')
  studentId = await person('student', 'student')
  refs = await seedReferenceData({
    admin,
    subjectCode: `SM${suffix}`,
    subjectName: `SM Subject ${suffix}`,
    topicCode: `SM${suffix}-01`,
    topicName: `SM Topic ${suffix}`,
  })
  await seedQuestions({
    admin,
    orgId,
    createdBy: adminId,
    subjectId: refs.subjectId,
    topicId: refs.topicId,
    count: 1,
  })
})

afterAll(async () => {
  const errors: string[] = []

  try {
    if (orgId) {
      const { data, error } = await admin.storage.from(BUCKET).list(orgId)
      if (error) console.error('[sign-in-method] list for cleanup failed:', error.message)
      const paths = (data ?? []).map((file) => `${orgId}/${file.name}`)
      if (paths.length > 0) {
        const { error: removeError } = await admin.storage.from(BUCKET).remove(paths)
        if (removeError) console.error('[sign-in-method] remove failed:', removeError.message)
      }
      await cleanupTestData({ admin, orgId, userIds: [adminId, studentId].filter(Boolean) })
    }
    if (refs) await cleanupReferenceData({ admin, refs: [refs] })
  } catch (e) {
    errors.push(`cleanup: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
})

describe('a sign-in with a mailed code', () => {
  it('reads no row, also not through an embedded table, while a password sign-in does', async () => {
    const own = [{ id: studentId, organizations: { id: orgId } }]
    const password = await signInByPassword('student')
    expect((await readOwnRow(password)).data).toEqual(own)
    expect((await readOwnRow(await renew(password))).data).toEqual(own)
    const code = await signInByCode('student')

    expect(await readOwnRow(code)).toMatchObject(ENDED)
    expect(await readOwnRow(await renew(code))).toMatchObject(ENDED)
  })

  it('gets no answer from a database function and writes nothing through it', async () => {
    await clearActiveSessions({ admin, orgId })
    const password = await signInByPassword('student')
    const staff = await signInByPassword('admin')
    const start = await written()
    expect((await recordPasswordReset(staff)).error).toBeNull()
    expect((await startStudy(password)).error).toBeNull()
    expect(await written()).toEqual({ events: (start.events ?? 0) + 1, sessions: 1 })
    await clearActiveSessions({ admin, orgId })
    const code = await signInByCode('student')
    const staffCode = await signInByCode('admin')
    const before = await written()

    expect(await recordPasswordReset(staffCode)).toMatchObject(ENDED)
    expect(await startStudy(code)).toMatchObject(ENDED)
    expect(await written()).toEqual(before)
  })

  it('cannot upload, list, replace or remove a question image', async () => {
    const owner = (await signInByPassword('admin')).storage.from(BUCKET)
    const png = { contentType: 'image/png' }
    const replace = { ...png, upsert: true }
    const names = async () =>
      (await admin.storage.from(BUCKET).list(orgId)).data?.map((f) => f.name)
    expect((await owner.upload(`${orgId}/kept.png`, PNG, png)).error).toBeNull()
    expect((await owner.list(orgId)).data?.map((f) => f.name)).toEqual(['kept.png'])
    const code = (await signInByCode('admin')).storage.from(BUCKET)

    expect((await code.upload(`${orgId}/late.png`, PNG, png)).error).not.toBeNull()
    expect((await code.list(orgId)).data ?? []).toEqual([])
    expect((await code.upload(`${orgId}/kept.png`, PNG, replace)).error).not.toBeNull()
    expect((await code.remove([`${orgId}/kept.png`])).data ?? []).toEqual([])
    expect(await names()).toEqual(['kept.png'])
    // Decision 69: the public address of a picture stays open.
    expect((await fetch(code.getPublicUrl(`${orgId}/kept.png`).data.publicUrl)).status).toBe(200)
  })
})
