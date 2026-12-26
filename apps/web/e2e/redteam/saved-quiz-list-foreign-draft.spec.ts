/**
 * Red Team Spec: the saved quiz list and direct draft reads — Vector TV
 *
 * TV (idor): an attacker in the victim's school opens the quiz page, also with the victim's id in
 *     the address, and reads `quiz_drafts` with four forms of a column list.
 *     The page holds no draft of the victim and no answer key, not even the attacker's own.
 *     The direct reads return no draft of the victim.
 *     CONTROL: the page holds the id of the attacker's own draft, and the direct reads return that
 *     draft.
 *
 * Status: Expected to PASS.
 */

import { randomUUID } from 'node:crypto'
import { type BrowserContext, expect, test } from '@playwright/test'
import { buildConsentCookieValue } from '../../lib/consent/check-consent'
import { CONSENT_COOKIE } from '../../lib/consent/versions'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { E2E_REDTEAM_DRAFT_LIST_MARKER } from './helpers/seed-markers'
import { ATTACKER_EMAIL, ATTACKER_PASSWORD, seedRedTeamUsers } from './helpers/seed-users'
import { signInViaForm } from './server-action-capture'

const BASE_URL = 'http://localhost:3000'

test.describe('Red Team: saved quiz list and drafts of another student (TV)', () => {
  let admin: ReturnType<typeof getAdminClient>
  let attacker: Awaited<ReturnType<typeof createAuthenticatedClient>>
  let ctx: BrowserContext
  let orgId: string
  let victimUserId: string
  let attackerUserId: string

  test.beforeAll(async ({ browser }) => {
    admin = getAdminClient()
    const seed = await seedRedTeamUsers()
    orgId = seed.orgId
    victimUserId = seed.victimUserId
    attackerUserId = seed.attackerUserId
    attacker = await createAuthenticatedClient(ATTACKER_EMAIL, ATTACKER_PASSWORD)
    ctx = await browser.newContext({ storageState: undefined })
    await ctx.addCookies([
      { name: CONSENT_COOKIE, value: buildConsentCookieValue(attackerUserId), url: BASE_URL },
    ])
    const page = await ctx.newPage()
    await signInViaForm(page, { email: ATTACKER_EMAIL, password: ATTACKER_PASSWORD })
    await page.close()
  })

  // quiz_drafts is hard-delete by design (docs/database.md §3).
  test.afterEach(async () => {
    const { data, error } = await admin
      .from('quiz_drafts')
      .delete()
      .eq('session_config->>subjectName', E2E_REDTEAM_DRAFT_LIST_MARKER)
      .select('id')
    if (error) throw new Error(`afterEach: ${error.message}`)
    if ((data?.length ?? 0) > 0) console.info(`[draft-list] deleted ${data?.length} draft(s)`)
  })

  test.afterAll(async () => {
    await ctx?.close()
  })

  /** A draft with a unique answer key in its feedback. */
  const seedDraft = async (studentId: string): Promise<{ id: string; key: string }> => {
    const questionId = randomUUID()
    const key = randomUUID()
    const { data, error } = await admin
      .from('quiz_drafts')
      .insert({
        student_id: studentId,
        organization_id: orgId,
        session_config: { sessionId: randomUUID(), subjectName: E2E_REDTEAM_DRAFT_LIST_MARKER },
        question_ids: [questionId],
        answers: {},
        feedback: {
          [questionId]: { questionType: 'multiple_choice', isCorrect: true, correctOptionId: key },
        },
      })
      .select('id')
      .single()
    if (error || typeof data?.id !== 'string') throw new Error(`seedDraft: ${error?.message}`)
    return { id: data.id, key }
  }

  test('the quiz page holds no draft of another student and no answer key', async () => {
    const foreign = await seedDraft(victimUserId)
    const own = await seedDraft(attackerUserId)

    for (const path of [
      '/app/quiz?tab=saved',
      `/app/quiz?tab=saved&student_id=${victimUserId}&userId=${victimUserId}&draftId=x`,
    ]) {
      const response = await ctx.request.get(`${BASE_URL}${path}`)
      expect(response.status()).toBe(200)
      const body = await response.text()
      // CONTROL: the page holds the attacker's own draft.
      expect(body).toContain(own.id)
      expect(body).not.toContain(foreign.id)
      expect(body).not.toContain(own.key)
      expect(body).not.toContain(foreign.key)
    }
  })

  test("a direct read with four forms of a column list returns no other student's draft", async () => {
    const foreign = await seedDraft(victimUserId)
    const own = await seedDraft(attackerUserId)

    for (const columns of ['*', '', '*::text', '"*"']) {
      const { data, error } = await attacker
        .from('quiz_drafts')
        .select(columns)
        .in('id', [foreign.id, own.id])
      expect(error, `columns ${columns}`).toBeNull()
      expect(data, `columns ${columns}`).toHaveLength(1)
      // CONTROL: each column list returns the attacker's own draft.
      const body = JSON.stringify(data)
      expect(body).toContain(own.id)
      expect(body).not.toContain(foreign.id)
      expect(body).not.toContain(foreign.key)
    }
  })
})
