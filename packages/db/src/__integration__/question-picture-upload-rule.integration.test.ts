import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupTestData } from './cleanup'
import { fixtureSuffix } from './fixture-suffix'
import { createTestOrg, createTestUser, getAdminClient, getAuthenticatedClient } from './setup'

/** #2397: the row rules allow an admin only a normal upload of a question picture. */

const BUCKET = 'question-images'
const PASSWORD = 'test-pass-123'
const PNG = { contentType: 'image/png' }

const suffix = fixtureSuffix()
const service = getAdminClient()
const email = `picture-rule-${suffix}@test.local`

let orgId: string
let userId: string
let orgAdmin: SupabaseClient

const bytes = (text: string) => new Blob([text], { type: 'image/png' })
const newPath = () => `${orgId}/${crypto.randomUUID()}.png`

const upload = (path: string, text: string, upsert = false) =>
  orgAdmin.storage.from(BUCKET).upload(path, bytes(text), { ...PNG, upsert })

/** The text of the stored file, or null when the store has no such file. */
async function content(path: string): Promise<string | null> {
  const [folder, name] = path.split('/')
  const found = await service.storage.from(BUCKET).list(folder, { search: name })
  if (found.error) throw new Error(`list: ${found.error.message}`)
  if (!found.data.some((file) => file.name === name)) return null
  const { data, error } = await service.storage.from(BUCKET).download(path)
  if (error) throw new Error(`download: ${error.message}`)
  return data.text()
}

async function storedPicture(): Promise<string> {
  const path = newPath()
  const { error } = await upload(path, 'original')
  if (error) throw new Error(`upload: ${error.message}`)
  return path
}

/** A resumable (TUS) upload: create it, then send the bytes when the service accepted it. */
async function resumableUpload(token: string, path: string, text: string) {
  const base64 = (value: string) => Buffer.from(value).toString('base64')
  const headers = {
    authorization: `Bearer ${token}`,
    apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string,
    'tus-resumable': '1.0.0',
  }
  const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/upload/resumable`
  const created = await fetch(url, {
    method: 'POST',
    headers: {
      ...headers,
      'upload-length': String(Buffer.byteLength(text)),
      'upload-metadata': `bucketName ${base64(BUCKET)},objectName ${base64(path)},contentType ${base64('image/png')}`,
    },
  })
  const location = created.headers.get('location')
  if (location) {
    const sent = await fetch(location, {
      method: 'PATCH',
      headers: {
        ...headers,
        'content-type': 'application/offset+octet-stream',
        'upload-offset': '0',
      },
      body: text,
    })
    if (!sent.ok) throw new Error(`resumable bytes: ${sent.status} ${await sent.text()}`)
  }
  return { status: created.status, stored: await content(path) }
}

beforeAll(async () => {
  orgId = await createTestOrg({
    admin: service,
    name: `picture rule ${suffix}`,
    slug: `picture-rule-${suffix}`,
  })
  userId = await createTestUser({
    admin: service,
    orgId,
    email,
    password: PASSWORD,
    role: 'admin',
  })
  orgAdmin = await getAuthenticatedClient({ email, password: PASSWORD })
})

afterAll(async () => {
  if (!orgId) return
  const errors: string[] = []
  const { data, error } = await service.storage.from(BUCKET).list(orgId)
  if (error) errors.push(`list: ${error.message}`)
  const paths = (data ?? []).map((file) => `${orgId}/${file.name}`)
  if (paths.length > 0) {
    const removed = await service.storage.from(BUCKET).remove(paths)
    if (removed.error) errors.push(`remove: ${removed.error.message}`)
  }
  try {
    await cleanupTestData({ admin: service, orgId, userIds: userId ? [userId] : [] })
  } catch (e) {
    errors.push(`cleanup: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
})

const REFUSED = { message: expect.stringContaining('row-level security') }

describe('a signed-in admin and the question pictures of the own organisation', () => {
  // The control of the refusals below: the same admin, folder and file type.
  it('uploads a new picture as the app does, and uploads over it', async () => {
    const path = newPath()

    expect((await upload(path, 'first')).error).toBeNull()
    expect(await content(path)).toBe('first')
    expect((await upload(path, 'second', true)).error).toBeNull()
    expect(await content(path)).toBe('second')
  })

  it('gets no signed upload address for a new picture', async () => {
    const signed = await orgAdmin.storage.from(BUCKET).createSignedUploadUrl(newPath())

    expect(signed.error).toMatchObject(REFUSED)
    expect(signed.data).toBeNull()
  })

  it('gets no signed upload address that replaces a stored picture', async () => {
    const path = await storedPicture()

    const signed = await orgAdmin.storage.from(BUCKET).createSignedUploadUrl(path, { upsert: true })

    expect(signed.error).toMatchObject(REFUSED)
    expect(signed.data).toBeNull()
  })

  it('cannot copy a stored picture to a new name', async () => {
    const source = await storedPicture()
    const target = newPath()

    const copied = await orgAdmin.storage.from(BUCKET).copy(source, target)

    expect(copied.error).toMatchObject(REFUSED)
    expect(await content(target)).toBeNull()
  })

  it('cannot replace a stored picture with a replacement request', async () => {
    const path = await storedPicture()

    const replaced = await orgAdmin.storage.from(BUCKET).update(path, bytes('replaced'), PNG)

    expect(replaced.error).toMatchObject(REFUSED)
    expect(await content(path)).toBe('original')
  })

  it('cannot make a resumable upload', async () => {
    const { data, error } = await orgAdmin.auth.getSession()
    if (error || !data.session) throw new Error(`session: ${error?.message ?? 'none'}`)

    // The same request with the privileged key is accepted and stores the picture.
    const control = await resumableUpload(
      process.env.SUPABASE_SERVICE_ROLE_KEY as string,
      newPath(),
      'resumable',
    )
    expect(control).toEqual({ status: 201, stored: 'resumable' })

    const refused = await resumableUpload(data.session.access_token, newPath(), 'resumable')

    expect(refused).toEqual({ status: 403, stored: null })
  })
})
