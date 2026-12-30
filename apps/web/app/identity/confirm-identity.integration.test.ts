// #2319: the identity step stores the date that the student typed and stamps the confirmation.
import { createServerSupabaseClient } from '@repo/db/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CURRENT_PRIVACY_VERSION, CURRENT_TOS_VERSION } from '@/lib/consent/versions'
import {
  cleanupTestData,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  signInAs,
} from '@/lib/integration-support/harness'
import { confirmIdentity } from './actions/confirm-identity'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const acceptedEmail = `int-confirm-accepted-${suffix}@test.local`
const openEmail = `int-confirm-open-${suffix}@test.local`

let orgId: string
let acceptedId: string
let openId: string

async function createStudent(email: string) {
  const id = await createTestUser({
    admin,
    orgId,
    email,
    password,
    role: 'student',
    fullName: 'Stored Name',
  })
  const { error } = await admin
    .from('users')
    .update({ date_of_birth: '1990-05-04', date_of_birth_confirmed_at: null })
    .eq('id', id)
  expect(error).toBeNull()
  return id
}

async function acceptDocuments() {
  const supabase = await createServerSupabaseClient()
  for (const [type, version] of [
    ['terms_of_service', CURRENT_TOS_VERSION],
    ['privacy_policy', CURRENT_PRIVACY_VERSION],
  ] as const) {
    const { error } = await supabase.rpc('record_consent', {
      p_document_type: type,
      p_document_version: version,
      p_accepted: true,
    })
    expect(error).toBeNull()
  }
}

async function stored(id: string) {
  const { data, error } = await admin
    .from('users')
    .select('full_name, date_of_birth, date_of_birth_confirmed_at')
    .eq('id', id)
    .single()
  expect(error).toBeNull()
  return data
}

beforeAll(async () => {
  orgId = await createTestOrg({ admin, name: `confirm ${suffix}`, slug: `confirm-${suffix}` })
  acceptedId = await createStudent(acceptedEmail)
  openId = await createStudent(openEmail)
})

afterAll(async () => {
  await cleanupTestData({ admin, orgId, userIds: [acceptedId, openId] })
})

describe('confirming the own date of birth', () => {
  it('stores the typed date with a confirmation and replaces the stored name', async () => {
    await signInAs(acceptedEmail, password)
    await acceptDocuments()

    const result = await confirmIdentity({ dateOfBirth: '1991-06-07', fullName: 'Other Name' })

    expect(result).toEqual({ success: true, savedAt: expect.any(Number) })
    const after = await stored(acceptedId)
    expect(after).toMatchObject({ full_name: 'Other Name', date_of_birth: '1991-06-07' })
    expect(after?.date_of_birth_confirmed_at).toEqual(expect.any(String))
    const changes = await admin
      .from('user_identity_changes')
      .select('field, old_value, new_value, changed_by')
      .eq('user_id', acceptedId)
      .order('field')
    expect(changes.data).toEqual([
      {
        field: 'date_of_birth',
        old_value: '1990-05-04',
        new_value: '1991-06-07',
        changed_by: acceptedId,
      },
      {
        field: 'full_name',
        old_value: 'Stored Name',
        new_value: 'Other Name',
        changed_by: acceptedId,
      },
    ])
  })

  it('writes nothing for a student who has not accepted the documents', async () => {
    const before = await stored(openId)
    expect(before?.date_of_birth).toBe('1990-05-04')
    await signInAs(openEmail, password)

    const result = await confirmIdentity({ dateOfBirth: '1991-06-07' })

    expect(result).toEqual({
      success: false,
      error: 'Accept the terms and the privacy notice first. Reload this page to open them.',
    })
    expect(await stored(openId)).toEqual(before)
  })
})
