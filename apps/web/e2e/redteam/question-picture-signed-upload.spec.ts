/**
 * Red Team Spec — Vector UQ: a signed upload address for a question picture.
 * Guard: question_images_admin_insert on storage.objects allows an admin only a normal upload.
 * Attack: an in-org admin asks the Storage API for a signed upload address, for a new picture and,
 * with `upsert`, for a stored one.
 * CONTROL: the same admin uploads a picture in the same folder with a normal upload.
 */

import { expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { E2E_REDTEAM_UQ_MARKER as MARKER } from './helpers/seed-markers'
import { seedRedTeamAdmin } from './helpers/seed-users'

const BUCKET = 'question-images'
const ORIGINAL = 'original-bytes'
const PNG = { contentType: 'image/png' }
const REFUSED = { message: expect.stringContaining('row-level security') }

test.describe('Red Team: an admin gets no signed upload address (UQ)', () => {
  let orgAdmin: SupabaseClient
  let orgId: string
  const paths = new Set<string>()

  const newPath = () => {
    const path = `${orgId}/${MARKER}${crypto.randomUUID()}.png`
    paths.add(path)
    return path
  }

  const names = async () => {
    const { data, error } = await getAdminClient()
      .storage.from(BUCKET)
      .list(orgId, { search: MARKER })
    if (error) throw new Error(`list: ${error.message}`)
    return data.map((file) => `${orgId}/${file.name}`)
  }

  const content = async (path: string) => {
    const { data, error } = await getAdminClient().storage.from(BUCKET).download(path)
    if (error) throw new Error(`download ${path}: ${error.message}`)
    return data.text()
  }

  const storedPicture = async () => {
    const path = newPath()
    const body = new Blob([ORIGINAL], { type: 'image/png' })
    const { error } = await orgAdmin.storage.from(BUCKET).upload(path, body, PNG)
    if (error) throw new Error(`upload ${path}: ${error.message}`)
    return path
  }

  test.beforeAll(async () => {
    const creds = await seedRedTeamAdmin()
    orgId = creds.orgId
    orgAdmin = await createAuthenticatedClient(creds.email, creds.password)
  })

  test.afterEach(async () => {
    try {
      if (paths.size === 0) return
      const { error } = await getAdminClient()
        .storage.from(BUCKET)
        .remove([...paths])
      if (error) throw new Error(`afterEach: remove: ${error.message}`)
    } finally {
      paths.clear()
    }
  })

  test('an admin uploads a picture with a normal upload (control)', async () => {
    const path = await storedPicture()
    expect(await content(path)).toBe(ORIGINAL)
  })

  test('an admin gets no signed upload address for a new picture', async () => {
    await storedPicture()
    const path = newPath()

    const signed = await orgAdmin.storage.from(BUCKET).createSignedUploadUrl(path)

    expect(signed.error).toMatchObject(REFUSED)
    expect(signed.data).toBeNull()
    expect(await names()).not.toContain(path)
  })

  test('an admin gets no signed upload address that replaces a stored picture', async () => {
    const path = await storedPicture()

    const signed = await orgAdmin.storage.from(BUCKET).createSignedUploadUrl(path, { upsert: true })

    expect(signed.error).toMatchObject(REFUSED)
    expect(signed.data).toBeNull()
    expect(await content(path)).toBe(ORIGINAL)
  })
})
