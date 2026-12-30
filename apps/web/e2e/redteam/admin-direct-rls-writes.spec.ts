/**
 * Red Team Spec: direct PostgREST writes by an admin through the row rules that test `is_admin()`.
 *   TJ: an admin of another organisation deletes a comment of this organisation, by id and with no
 *       filter. `question_comments_delete_admin` has no organisation test. The SELECT rules
 *       (`question_comments_select_visible_question`) hold the delete by id. `safeupdate` holds the
 *       delete with no filter.
 *       CONTROL: an admin of this organisation deletes the same row.
 *   U:  an admin deletes a soft-deleted comment. The SELECT rules hold this delete:
 *       `question_comments_delete_admin` has no `deleted_at` term.
 *       CONTROL: the same row, not soft-deleted.
 *   TK: a deactivated admin with a token from before the deactivation deletes a comment and updates
 *       a question and a subject. The API refuses it with `sign_in_ended`. The row rules refuse it
 *       too, past that check (`asPerson`): the SELECT rules hide the three rows from the deactivated admin.
 *       The admin also inserts a subject with a code that exists. An insert with no row back does not
 *       use the SELECT rules, so its refusal comes from the write rule.
 *       CONTROL: the same token does each write before the deactivation. The insert then passes the
 *       write rule and stops at the unique code.
 *
 * Hermetic: comments carry the marker as body. The TK updates write the stored value again. The TK
 * admin is a throwaway user and stays soft-deleted between runs.
 * Status: Expected to PASS.
 */

import { expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { asPerson } from '../../../../packages/db/src/__integration__/as-person'
import { getAdminClient } from '../helpers/supabase'
import { cleanupFixtures, createFixtureTracker } from './helpers/cleanup'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { upsertUser } from './helpers/seed-core'
import { E2E_REDTEAM_ADMIN_WRITES_MARKER as MARKER } from './helpers/seed-markers'
import { seedCrossOrgAdmin, seedRedTeamAdmin, seedRedTeamUsers } from './helpers/seed-users'

const THROWAWAY_EMAIL = 'redteam-tk-deactivated-admin@lmsplus.local'
const THROWAWAY_PASSWORD = 'redteam-tk-deactivated-admin-2026!'
/** `safeupdate`: a DELETE without a WHERE clause. */
const NO_WHERE_CLAUSE = '21000'
const DUPLICATE_VALUE = '23505'
const REFUSED_BY_ROW_RULE = '42501'

test.describe('Red Team: admin direct row rule writes (TJ, TK, U)', () => {
  test.setTimeout(120_000)

  const tracker = createFixtureTracker()

  let service: ReturnType<typeof getAdminClient>
  let orgAdmin: SupabaseClient
  let otherOrgAdmin: SupabaseClient
  let throwawayId: string
  let victimId: string
  let question: { id: string; difficulty: string; subject_id: string }
  let subject: { code: string; name: string; short: string; sort_order: number }

  const seedComment = async (deletedAt: string | null = null): Promise<string> => {
    const { data, error } = await service
      .from('question_comments')
      .insert({
        question_id: question.id,
        user_id: victimId,
        body: MARKER,
        deleted_at: deletedAt,
      })
      .select('id')
      .single()
    if (error || !data) throw new Error(`seed comment: ${error?.message}`)
    tracker.comments.add(data.id)
    return data.id
  }

  const commentExists = async (id: string): Promise<boolean> => {
    const { data, error } = await service.from('question_comments').select('id').eq('id', id)
    if (error) throw new Error(`read comment: ${error.message}`)
    return data.length === 1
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

  test.beforeAll(async () => {
    service = getAdminClient()
    const { victimUserId, orgId } = await seedRedTeamUsers()
    victimId = victimUserId
    const { data: q, error: qErr } = await service
      .from('questions')
      .select('id, difficulty, subject_id')
      .eq('organization_id', orgId)
      .eq('status', 'active')
      .is('deleted_at', null)
      .order('id')
      .limit(1)
      .single()
    if (qErr || !q) throw new Error(`question: ${qErr?.message}`)
    question = q
    const { data: s, error: sErr } = await service
      .from('easa_subjects')
      .select('code, name, short, sort_order')
      .eq('id', q.subject_id)
      .single()
    if (sErr || !s) throw new Error(`subject: ${sErr?.message}`)
    subject = s

    const own = await seedRedTeamAdmin()
    orgAdmin = await createAuthenticatedClient(own.email, own.password)
    const other = await seedCrossOrgAdmin()
    otherOrgAdmin = await createAuthenticatedClient(other.email, other.password)
    throwawayId = await upsertUser(service, THROWAWAY_EMAIL, THROWAWAY_PASSWORD, orgId, 'admin')
  })

  test.afterEach(async () => {
    const errors: string[] = []
    try {
      await cleanupFixtures(service, tracker)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    try {
      await setThrowawayDeleted(new Date().toISOString())
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`afterEach: ${errors.join('; ')}`)
  })

  test('TJ: an admin of another organisation cannot delete a comment of this organisation', async () => {
    const commentId = await seedComment()

    const role = await otherOrgAdmin.rpc('is_admin')
    expect(role.error).toBeNull()
    expect(role.data).toBe(true)

    // No `.select()`: the request asks for no row back.
    const byId = await otherOrgAdmin.from('question_comments').delete().eq('id', commentId)
    expect(byId.error).toBeNull()
    expect(await commentExists(commentId)).toBe(true)

    const all = await otherOrgAdmin.from('question_comments').delete()
    expect(all.error?.code).toBe(NO_WHERE_CLAUSE)
    expect(await commentExists(commentId)).toBe(true)

    const control = await orgAdmin.from('question_comments').delete().eq('id', commentId)
    expect(control.error).toBeNull()
    expect(await commentExists(commentId)).toBe(false)
  })

  test('U: an admin cannot remove the row of a soft-deleted comment', async () => {
    const deletedId = await seedComment(new Date().toISOString())
    const liveId = await seedComment()

    const attack = await orgAdmin.from('question_comments').delete().eq('id', deletedId)
    expect(attack.error).toBeNull()
    expect(await commentExists(deletedId)).toBe(true)

    const control = await orgAdmin.from('question_comments').delete().eq('id', liveId)
    expect(control.error).toBeNull()
    expect(await commentExists(liveId)).toBe(false)
  })

  test('TK: a deactivated admin with an old token cannot write through the admin row rules', async () => {
    await setThrowawayDeleted(null)
    const client = await createAuthenticatedClient(THROWAWAY_EMAIL, THROWAWAY_PASSWORD)
    const changedRows = async (commentId: string) => {
      const comment = await client
        .from('question_comments')
        .delete()
        .eq('id', commentId)
        .select('id')
      const edit = await client
        .from('questions')
        .update({ difficulty: question.difficulty })
        .eq('id', question.id)
        .select('id')
      const subjectEdit = await client
        .from('easa_subjects')
        .update({ name: subject.name })
        .eq('id', question.subject_id)
        .select('id')
      return {
        errors: [comment, edit, subjectEdit].map((r) => r.error?.code ?? null),
        comment: comment.data?.length,
        question: edit.data?.length,
        subject: subjectEdit.data?.length,
      }
    }

    // The row rules, past the request check.
    const throwaway = asPerson(throwawayId)
    const changedByRowRules = async (commentId: string) => [
      await throwaway.rows(`DELETE FROM question_comments WHERE id = '${commentId}' RETURNING id`),
      await throwaway.rows(
        `UPDATE questions SET difficulty = difficulty WHERE id = '${question.id}' RETURNING id`,
      ),
      await throwaway.rows(
        `UPDATE easa_subjects SET name = name WHERE id = '${question.subject_id}' RETURNING id`,
      ),
    ]
    const insertByRowRules = () =>
      throwaway.write(
        `INSERT INTO easa_subjects (code, name, short, sort_order)
         VALUES (${[subject.code, subject.name, subject.short].map((v) => `'${v.replaceAll("'", "''")}'`).join(', ')}, ${subject.sort_order})`,
      )

    // No `.select()`: the request asks for no row back.
    const insertErrorCode = async () =>
      (await client.from('easa_subjects').insert(subject)).error?.code

    expect(await changedRows(await seedComment())).toEqual({
      errors: [null, null, null],
      comment: 1,
      question: 1,
      subject: 1,
    })
    expect(await insertErrorCode()).toBe(DUPLICATE_VALUE)
    const allowedId = await seedComment()
    expect((await changedByRowRules(allowedId)).map((r) => r.data)).toEqual([
      [{ id: allowedId }],
      [{ id: question.id }],
      [{ id: question.subject_id }],
    ])
    expect((await insertByRowRules()).error?.code).toBe(DUPLICATE_VALUE)

    await setThrowawayDeleted(new Date().toISOString())
    const survivor = await seedComment()
    expect((await changedRows(survivor)).errors).toEqual(Array(3).fill('sign_in_ended'))
    expect(await insertErrorCode()).toBe('sign_in_ended')
    expect(await changedByRowRules(survivor)).toEqual(Array(3).fill({ data: [], error: null }))
    expect((await insertByRowRules()).error?.code).toBe(REFUSED_BY_ROW_RULE)
    expect(await commentExists(survivor)).toBe(true)
  })
})
