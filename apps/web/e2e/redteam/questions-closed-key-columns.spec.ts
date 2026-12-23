/**
 * Red Team Spec: the closed key columns of `questions` (Vector SP, #2310)
 *
 * R-ASSESS-02: an answer key lives only in a column that `authenticated` cannot read.
 * `answer-key-functions-catalog.integration.test.ts` guards the function path. This spec
 * guards the table path for a same-org student, for all seven key columns:
 *   SP1: direct SELECT of the column -> 42501.
 *   SP2: the column as a filter only (a boolean oracle) -> 42501.
 *   SP3: the column as a sort key only (an order oracle) -> 42501.
 *   SP4: the column through a resource embed from quiz_session_answers / student_responses
 *        -> 42501.
 * Controls: the service role reads a value for each key column on the fixtures; the student
 * reads, filters, sorts and embeds the same rows on `question_text`.
 * The spec only reads: fixtures go in once in beforeAll and are soft-deleted in afterAll.
 */

import { expect, test } from '@playwright/test'
import { deriveContentId } from '../../scripts/content-ids'
import { deriveLabelId, deriveZoneId } from '../../scripts/diagram-content'
import { must } from '../helpers/narrow'
import { getAdminClient } from '../helpers/supabase'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { E2E_REDTEAM_SP_MARKER } from './helpers/seed-markers'
import { seedRedTeamStudent, VICTIM_EMAIL, VICTIM_PASSWORD } from './helpers/seed-users'

const KEY_COLUMNS = [
  'correct_option_id',
  'canonical_answer',
  'accepted_synonyms',
  'dialog_template',
  'blanks_config',
  'ordering_items',
  'diagram_config',
] as const

const MARKER_LIKE = `${E2E_REDTEAM_SP_MARKER}%`
const DIALOG_BLANKS = [{ index: 0, canonical: 'cleared to land', synonyms: [] as string[] }]
const ORDER_ITEMS = ['MAYDAY MAYDAY MAYDAY', 'Golf Bravo Charlie', 'engine failure'].map(
  (text) => ({ id: deriveContentId('o', [text]), text }),
)
const DIAGRAM_IMAGE_REF = 'rwy-27-09-lh-pattern'
const DIAGRAM_ZONES = [0, 1].map((i) => ({
  id: deriveZoneId(DIAGRAM_IMAGE_REF, i),
  x: 0.1 + i * 0.5,
  y: 0.1,
  w: 0.2,
  h: 0.2,
}))
const LBL_UPWIND = deriveLabelId('Upwind Leg')
const LBL_DOWNWIND = deriveLabelId('Downwind Leg')
const DIAGRAM_CONFIG = {
  image_ref: DIAGRAM_IMAGE_REF,
  zones: DIAGRAM_ZONES,
  labels: [
    { id: LBL_UPWIND, text: 'Upwind Leg' },
    { id: LBL_DOWNWIND, text: 'Downwind Leg' },
  ],
  answer: [
    { zone_id: must(DIAGRAM_ZONES[0], 'zone 0').id, label_id: LBL_UPWIND },
    { zone_id: must(DIAGRAM_ZONES[1], 'zone 1').id, label_id: LBL_DOWNWIND },
  ],
}

const EMBED_SOURCES = ['quiz_session_answers', 'student_responses'] as const

test.describe('Red Team: closed key columns of questions (Vector SP)', () => {
  let admin: ReturnType<typeof getAdminClient>
  let student: Awaited<ReturnType<typeof createAuthenticatedClient>>
  let targetIds: string[] = []

  async function sweepFixtures(label: string): Promise<void> {
    const { data, error } = await admin
      .from('questions')
      .update({ deleted_at: new Date().toISOString() })
      .like('question_number', MARKER_LIKE)
      .is('deleted_at', null)
      .select('id')
    if (error) throw new Error(`SP ${label} sweep failed: ${error.message}`)
    if ((data?.length ?? 0) > 0) {
      console.log(`[closed-key-columns] ${label}: soft-deleted ${data?.length} question(s)`)
    }
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    await sweepFixtures('pre')
    const { orgId } = await seedRedTeamStudent()
    student = await createAuthenticatedClient(VICTIM_EMAIL, VICTIM_PASSWORD)

    const { data: base, error: baseErr } = await admin
      .from('questions')
      .select('id, bank_id, subject_id, topic_id, subtopic_id, created_by')
      .eq('organization_id', orgId)
      .eq('question_type', 'multiple_choice')
      .eq('status', 'active')
      .is('deleted_at', null)
      .not('correct_option_id', 'is', null)
      .order('id', { ascending: true })
      .limit(1)
      .single()
    if (baseErr || !base) throw new Error(`beforeAll: base question: ${baseErr?.message}`)

    const common = {
      organization_id: orgId,
      bank_id: base.bank_id,
      subject_id: base.subject_id,
      topic_id: base.topic_id,
      subtopic_id: base.subtopic_id,
      created_by: base.created_by,
      question_text: `${E2E_REDTEAM_SP_MARKER} closed key columns fixture`,
      explanation_text: 'Red-team SP fixture explanation.',
      difficulty: 'medium' as const,
      status: 'active' as const,
      options: [] as unknown[],
      correct_option_id: null,
      canonical_answer: null,
      accepted_synonyms: [] as string[],
      dialog_template: null,
      blanks_config: [] as unknown[],
      ordering_items: [] as unknown[],
      diagram_config: null as unknown,
    }
    const { data: rows, error } = await admin
      .from('questions')
      .insert([
        {
          ...common,
          question_number: `${E2E_REDTEAM_SP_MARKER} short-answer`,
          question_type: 'short_answer',
          canonical_answer: 'squawk seven seven zero zero',
          accepted_synonyms: ['7700'],
        },
        {
          ...common,
          question_number: `${E2E_REDTEAM_SP_MARKER} dialog-fill`,
          question_type: 'dialog_fill',
          dialog_template: 'Tower: {{0|cleared to land}}.',
          blanks_config: DIALOG_BLANKS,
        },
        {
          ...common,
          question_number: `${E2E_REDTEAM_SP_MARKER} ordering`,
          question_type: 'ordering',
          ordering_items: ORDER_ITEMS,
        },
        {
          ...common,
          question_number: `${E2E_REDTEAM_SP_MARKER} diagram-label`,
          question_type: 'diagram_label',
          diagram_config: DIAGRAM_CONFIG,
        },
      ])
      .select('id')
    if (error || rows?.length !== 4) throw new Error(`beforeAll: fixture insert: ${error?.message}`)
    targetIds = [base.id as string, ...rows.map((r) => r.id as string)]
  })

  test.afterEach(async () => {
    // No-op: the tests only read. The fixtures are shared and soft-deleted in afterAll.
  })

  test.afterAll(async () => {
    if (!admin) return
    await sweepFixtures('post')
  })

  test('SP control: the service role reads a value for every key column', async () => {
    const { data, error } = await admin
      .from('questions')
      .select(KEY_COLUMNS.join(', '))
      .in('id', targetIds)
    expect(error).toBeNull()
    expect(data).not.toBeNull()
    const rows = (data ?? []) as unknown as Record<string, unknown>[]
    expect(rows).toHaveLength(5)
    for (const column of KEY_COLUMNS) {
      const values = rows
        .map((r) => r[column])
        .filter((v) => v !== null && !(Array.isArray(v) && v.length === 0))
      expect(values.length, column).toBeGreaterThan(0)
    }
  })

  test('SP control: the student reads, filters and sorts the same rows on question_text', async () => {
    const { data, error } = await student
      .from('questions')
      .select('id, question_text')
      .in('id', targetIds)
      .neq('question_text', '')
      .order('question_text')
    expect(error).toBeNull()
    expect(data).toHaveLength(5)
  })

  for (const column of KEY_COLUMNS) {
    test(`SP1: the student cannot SELECT ${column}`, async () => {
      const { data, error } = await student.from('questions').select(column).in('id', targetIds)
      expect(error?.code).toBe('42501')
      expect(data).toBeNull()
    })

    test(`SP2: the student cannot filter on ${column}`, async () => {
      const { data, error } = await student
        .from('questions')
        .select('id')
        .in('id', targetIds)
        .not(column, 'is', null)
      expect(error?.code).toBe('42501')
      expect(data).toBeNull()
    })

    test(`SP3: the student cannot sort on ${column}`, async () => {
      const { data, error } = await student
        .from('questions')
        .select('id')
        .in('id', targetIds)
        .order(column)
      expect(error?.code).toBe('42501')
      expect(data).toBeNull()
    })
  }

  for (const source of EMBED_SOURCES) {
    test(`SP4 control: the student embeds questions(question_text) from ${source}`, async () => {
      const { error } = await student.from(source).select('question_id, questions(question_text)')
      expect(error).toBeNull()
    })

    for (const column of KEY_COLUMNS) {
      test(`SP4: the student cannot embed questions(${column}) from ${source}`, async () => {
        const { data, error } = await student
          .from(source)
          .select(`question_id, questions(${column})`)
        expect(error?.code).toBe('42501')
        expect(data).toBeNull()
      })
    }
  }
})
