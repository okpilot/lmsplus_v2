/**
 * Red Team Spec: direct writes by an admin to exam configurations and stored files.
 *   TL: a deactivated admin with a token from before the deactivation uploads, overwrites, moves and
 *       deletes a file of the own organisation. Each rule of the store needs a live sign-in
 *       (`private.sign_in_is_live()`), so a listing shows no file and each write is refused.
 *       CONTROL: the same token does each write before the deactivation.
 *   TM: an admin of another organisation adds an exam configuration to this organisation, and adds
 *       and deletes a distribution by the id of a configuration of this organisation. The
 *       distribution has its organisation through its parent row only. An admin of this organisation
 *       moves a configuration to the other organisation.
 *       CONTROL: an admin of this organisation passes each rule.
 *   TN: a deactivated admin with an old token does the writes of TM in the own organisation.
 *       The API refuses it with `sign_in_ended`. The row rules refuse it too, past that check
 *       (`asPerson`).
 *       CONTROL: the same token passes each rule before the deactivation.
 *   Limits of TM and TN: the refused delete (TM, TN) and the refused move of a configuration (TM)
 *       also need the SELECT rule, which has the same organisation and role test. The row rules of
 *       `exam_configs` also apply inside the sub-select of the INSERT rule of the distributions, so
 *       the same is true for the refused insert of a distribution (TM, TN).
 *       `packages/db/src/__integration__/row-rules.known.ts` holds these rules: DELETE and INSERT of
 *       the distributions, and WITH CHECK of the UPDATE of the configurations.
 *   Limit of TN: the organisation test of these write rules also refuses a deactivated admin,
 *       because the SELECT rule of `users` hides the own row. `row-rules.known.ts` holds the role
 *       test.
 *
 * Hermetic: each test makes its own configuration and files. The throwaway admin stays soft-deleted
 * between runs.
 * Status: Expected to PASS.
 */

import { expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { asPerson } from '../../../../packages/db/src/__integration__/as-person'
import { deleteExamConfigDistributions } from '../helpers/exam-config-cleanup'
import { removeQuestionImages } from '../helpers/question-image-cleanup'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { upsertUser } from './helpers/seed-core'
import { E2E_REDTEAM_TL_MARKER as MARKER } from './helpers/seed-markers'
import { seedCrossOrgAdmin, seedRedTeamAdmin } from './helpers/seed-users'

const BUCKET = 'question-images'
const THROWAWAY_EMAIL = 'redteam-tl-deactivated-admin@lmsplus.local'
const THROWAWAY_PASSWORD = 'redteam-tl-deactivated-admin-2026!'
const DUPLICATE_VALUE = '23505'
const REFUSED_BY_ROW_RULE = '42501'

test.describe('Red Team: admin direct configuration and stored file writes (TL, TM, TN)', () => {
  test.setTimeout(120_000)

  const configIds = new Set<string>()
  const paths = new Set<string>()

  let service: ReturnType<typeof getAdminClient>
  let orgAdmin: SupabaseClient
  let otherOrgAdmin: SupabaseClient
  let orgId: string
  let otherOrgId: string
  let throwawayId: string
  let topic: { id: string; subject_id: string }

  const configRow = () => ({
    organization_id: orgId,
    subject_id: topic.subject_id,
    enabled: false,
    total_questions: 20,
    time_limit_seconds: 3600,
    pass_mark: 75,
  })

  const seedConfig = async (): Promise<string> => {
    const { data, error } = await service
      .from('exam_configs')
      .insert(configRow())
      .select('id')
      .single()
    if (error || !data) throw new Error(`seed configuration: ${error?.message}`)
    configIds.add(data.id)
    return data.id
  }

  const distributionRow = (configId: string) => ({
    exam_config_id: configId,
    topic_id: topic.id,
    subtopic_id: null,
    question_count: 5,
  })

  const distributionIds = async (configId: string): Promise<string[]> => {
    const { data, error } = await service
      .from('exam_config_distributions')
      .select('id')
      .eq('exam_config_id', configId)
    if (error) throw new Error(`read distributions: ${error.message}`)
    return data.map((row) => row.id)
  }

  /**
   * No `.select()`: the requests ask for no row back. The configuration of the same subject exists,
   * so an insert that passes the row rule stops at the unique index and adds no row.
   */
  const insertConfigCode = async (client: SupabaseClient) =>
    (await client.from('exam_configs').insert(configRow())).error?.code

  const insertDistributionCode = async (client: SupabaseClient, configId: string) =>
    (await client.from('exam_config_distributions').insert(distributionRow(configId))).error?.code

  const deleteDistributions = async (client: SupabaseClient, configId: string) => {
    const { error } = await client
      .from('exam_config_distributions')
      .delete()
      .eq('exam_config_id', configId)
    expect(error).toBeNull()
  }

  const expectAllowed = async (client: SupabaseClient, configId: string) => {
    expect(await insertConfigCode(client)).toBe(DUPLICATE_VALUE)
    expect(await distributionIds(configId)).toHaveLength(0)
    expect(await insertDistributionCode(client, configId)).toBeUndefined()
    expect(await distributionIds(configId)).toHaveLength(1)
    await deleteDistributions(client, configId)
    expect(await distributionIds(configId)).toHaveLength(0)
  }

  const expectRefused = async (client: SupabaseClient, configId: string) => {
    const { error } = await service
      .from('exam_config_distributions')
      .insert(distributionRow(configId))
    if (error) throw new Error(`seed distribution: ${error.message}`)
    const before = await distributionIds(configId)
    expect(before).toHaveLength(1)

    expect(await insertConfigCode(client)).toBe(REFUSED_BY_ROW_RULE)
    expect(await insertDistributionCode(client, configId)).toBe(REFUSED_BY_ROW_RULE)
    await deleteDistributions(client, configId)
    expect(await distributionIds(configId)).toEqual(before)
  }

  const setThrowawayDeleted = async (deletedAt: string | null) => {
    const { data, error } = await service
      .from('users')
      .update({ deleted_at: deletedAt })
      .eq('id', throwawayId)
      .select('id')
    if (error) throw new Error(`throwaway admin: ${error.message}`)
    if (data.length !== 1) throw new Error('throwaway admin: no row')
  }

  const removeConfigs = async (ids: string[]) => {
    if (ids.length === 0) return
    const { data, error } = await service
      .from('exam_configs')
      .update({ deleted_at: new Date().toISOString() })
      .in('id', ids)
      .select('id')
    if (error) throw new Error(`configurations: ${error.message}`)
    if (data.length !== ids.length) throw new Error('configurations: a row is missing')
  }

  const newPath = () => {
    const path = `${orgId}/${MARKER}${crypto.randomUUID()}.png`
    paths.add(path)
    return path
  }

  const upload = (client: SupabaseClient, path: string, text: string, upsert = false) =>
    client.storage
      .from(BUCKET)
      .upload(path, new Blob([text], { type: 'image/png' }), { contentType: 'image/png', upsert })

  const move = (client: SupabaseClient, from: string, to: string) =>
    client.storage.from(BUCKET).move(from, to)

  /** The text of the file, or null when the store has no such file. */
  const content = async (path: string): Promise<string | null> => {
    const [folder, name] = path.split('/')
    const found = await service.storage.from(BUCKET).list(folder, { search: name })
    if (found.error) throw new Error(`list ${path}: ${found.error.message}`)
    if (!found.data.some((file) => file.name === name)) return null
    const { data, error } = await service.storage.from(BUCKET).download(path)
    if (error) throw new Error(`download ${path}: ${error.message}`)
    return data.text()
  }

  test.beforeAll(async () => {
    service = getAdminClient()
    const own = await seedRedTeamAdmin()
    const other = await seedCrossOrgAdmin()
    orgId = own.orgId
    otherOrgId = other.orgId
    expect(orgId).not.toBe(otherOrgId)
    orgAdmin = await createAuthenticatedClient(own.email, own.password)
    otherOrgAdmin = await createAuthenticatedClient(other.email, other.password)
    throwawayId = await upsertUser(service, THROWAWAY_EMAIL, THROWAWAY_PASSWORD, orgId, 'admin')

    // One live configuration for each organisation and subject: use a subject that has none.
    const configs = await service
      .from('exam_configs')
      .select('subject_id')
      .eq('organization_id', orgId)
      .is('deleted_at', null)
    if (configs.error) throw new Error(`configurations: ${configs.error.message}`)
    const topics = await service
      .from('easa_topics')
      .select('id, subject_id, easa_subjects!inner(deleted_at)')
      .is('deleted_at', null)
      .is('easa_subjects.deleted_at', null)
      .order('id')
    if (topics.error) throw new Error(`topics: ${topics.error.message}`)
    const used = new Set(configs.data.map((row) => row.subject_id))
    const free = topics.data.find((row) => !used.has(row.subject_id))
    if (!free) throw new Error('no subject without a live configuration')
    topic = { id: free.id, subject_id: free.subject_id }
  })

  test.afterEach(async () => {
    const errors: string[] = []
    try {
      await deleteExamConfigDistributions([...configIds])
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    try {
      await removeConfigs([...configIds])
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    configIds.clear()
    try {
      await removeQuestionImages([...paths])
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    paths.clear()
    try {
      await setThrowawayDeleted(new Date().toISOString())
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`afterEach: ${errors.join('; ')}`)
  })

  test('TL: a deactivated admin with an old token cannot write a stored file', async () => {
    await setThrowawayDeleted(null)
    const client = await createAuthenticatedClient(THROWAWAY_EMAIL, THROWAWAY_PASSWORD)

    const path = newPath()
    expect((await upload(client, path, 'first')).error).toBeNull()
    expect(await content(path)).toBe('first')
    expect((await upload(client, path, 'second', true)).error).toBeNull()
    expect(await content(path)).toBe('second')
    const moved = newPath()
    expect((await move(client, path, moved)).error).toBeNull()
    expect(await content(path)).toBeNull()
    expect(await content(moved)).toBe('second')
    expect((await client.storage.from(BUCKET).remove([moved])).error).toBeNull()
    expect(await content(moved)).toBeNull()

    const survivor = newPath()
    expect((await upload(service, survivor, 'original')).error).toBeNull()
    await setThrowawayDeleted(new Date().toISOString())

    const [folder, name] = survivor.split('/')
    const listing = await client.storage.from(BUCKET).list(folder, { search: name })
    expect(listing.error).toBeNull()
    expect(listing.data).toEqual([])

    const added = newPath()
    expect((await upload(client, added, 'forged')).error).not.toBeNull()
    expect(await content(added)).toBeNull()
    expect((await upload(client, survivor, 'forged', true)).error).not.toBeNull()
    const target = newPath()
    expect((await move(client, survivor, target)).error).not.toBeNull()
    expect(await content(target)).toBeNull()
    expect(await content(survivor)).toBe('original')
    await client.storage.from(BUCKET).remove([survivor])
    expect(await content(survivor)).toBe('original')
  })

  test('TM: an admin cannot write exam configurations across organisations', async () => {
    const configId = await seedConfig()

    const role = await otherOrgAdmin.rpc('is_admin')
    expect(role.error).toBeNull()
    expect(role.data).toBe(true)

    await expectAllowed(orgAdmin, configId)
    await expectRefused(otherOrgAdmin, configId)

    const edit = await orgAdmin.from('exam_configs').update({ pass_mark: 80 }).eq('id', configId)
    expect(edit.error).toBeNull()
    const transfer = await orgAdmin
      .from('exam_configs')
      .update({ organization_id: otherOrgId })
      .eq('id', configId)
    expect(transfer.error?.code).toBe(REFUSED_BY_ROW_RULE)

    const stored = await service
      .from('exam_configs')
      .select('organization_id, pass_mark')
      .eq('id', configId)
      .single()
    expect(stored.error).toBeNull()
    expect(stored.data).toEqual({ organization_id: orgId, pass_mark: 80 })
  })

  test('TN: a deactivated admin with an old token cannot write exam configurations', async () => {
    const configId = await seedConfig()
    await setThrowawayDeleted(null)
    const client = await createAuthenticatedClient(THROWAWAY_EMAIL, THROWAWAY_PASSWORD)

    await expectAllowed(client, configId)
    const rules = asPerson(throwawayId)
    const insertConfig = `INSERT INTO exam_configs
        (organization_id, subject_id, enabled, total_questions, time_limit_seconds, pass_mark)
      VALUES ('${orgId}', '${topic.subject_id}', false, 20, 3600, 75)`
    const insertDistribution = `INSERT INTO exam_config_distributions
        (exam_config_id, topic_id, question_count)
      VALUES ('${configId}', '${topic.id}', 5)`
    const removeDistributions = `DELETE FROM exam_config_distributions
      WHERE exam_config_id = '${configId}' RETURNING id`
    expect((await rules.write(insertConfig)).error?.code).toBe(DUPLICATE_VALUE)
    expect((await rules.write(insertDistribution)).error).toBeNull()
    expect((await rules.rows(removeDistributions)).data).toHaveLength(1)

    await setThrowawayDeleted(new Date().toISOString())
    expect(await insertConfigCode(client)).toBe('sign_in_ended')
    expect(await insertDistributionCode(client, configId)).toBe('sign_in_ended')
    const seeded = await service.from('exam_config_distributions').insert(distributionRow(configId))
    expect(seeded.error).toBeNull()
    const removed = await client
      .from('exam_config_distributions')
      .delete()
      .eq('exam_config_id', configId)
    expect(removed.error?.code).toBe('sign_in_ended')
    expect((await rules.write(insertConfig)).error?.code).toBe(REFUSED_BY_ROW_RULE)
    expect((await rules.write(insertDistribution)).error?.code).toBe(REFUSED_BY_ROW_RULE)
    expect(await rules.rows(removeDistributions)).toEqual({ data: [], error: null })
    expect(await distributionIds(configId)).toHaveLength(1)
  })
})
