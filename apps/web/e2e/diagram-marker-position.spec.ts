import { expect, type Page, test } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { RWY_2709_IMAGE_REF } from '../app/app/quiz/session/_components/diagrams/rwy-2709-layout'
import { RWY_2709_LABELS, RWY_2709_ZONES } from '../scripts/rwy-2709-answer-key'
import { must } from './helpers/narrow'
import {
  cleanupStudentActiveSessions,
  getAdminClient,
  TEST_EMAIL,
  TEST_PASSWORD,
} from './helpers/supabase'

// Each test signs in through the form.
test.use({ storageState: { cookies: [], origins: [] } })

const MARKER = '[E2E_DIAGRAM_MARKER]'
// The viewBox of the RWY 27/09 artwork, in SVG user units.
const VIEW_BOX = { width: 160, height: 90 }
const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1280, height: 800 }

type Seed = { questionId: string; subjectId: string; topicId: string }
let seed: Seed | undefined

async function softDeleteMarkedQuestions(): Promise<void> {
  const { error } = await getAdminClient()
    .from('questions')
    .update({ deleted_at: new Date().toISOString() })
    .like('question_text', `${MARKER}%`)
    .is('deleted_at', null)
    .select('id')
  if (error) throw new Error(`softDeleteMarkedQuestions: ${error.message}`)
}

async function seedDiagramQuestion(): Promise<Seed> {
  const admin = getAdminClient()
  const { data: student, error: studentError } = await admin
    .from('users')
    .select('id, organization_id')
    .eq('email', TEST_EMAIL)
    .single()
  if (studentError) throw new Error(`seed student: ${studentError.message}`)
  const { data: bank, error: bankError } = await admin
    .from('question_banks')
    .select('id')
    .eq('organization_id', student.organization_id)
    .is('deleted_at', null)
    .limit(1)
    .single()
  if (bankError) throw new Error(`seed question bank: ${bankError.message}`)
  const { data: subject, error: subjectError } = await admin
    .from('easa_subjects')
    .select('id')
    .eq('code', 'RT')
    .single()
  if (subjectError) throw new Error(`seed subject: ${subjectError.message}`)
  const { data: topic, error: topicError } = await admin
    .from('easa_topics')
    .select('id')
    .eq('subject_id', subject.id)
    .eq('code', 'P3_MC')
    .single()
  if (topicError) throw new Error(`seed topic: ${topicError.message}`)
  const { data: subtopic, error: subtopicError } = await admin
    .from('easa_subtopics')
    .select('id')
    .eq('topic_id', topic.id)
    .eq('code', 'P3_PATTERN')
    .single()
  if (subtopicError) throw new Error(`seed subtopic: ${subtopicError.message}`)
  const { data: question, error } = await admin
    .from('questions')
    .insert({
      organization_id: student.organization_id,
      bank_id: bank.id,
      subject_id: subject.id,
      topic_id: topic.id,
      subtopic_id: subtopic.id,
      created_by: student.id,
      question_type: 'diagram_label',
      question_text: `${MARKER} Label the traffic pattern.`,
      explanation_text: 'Left-hand traffic pattern for RWY 27/09.',
      difficulty: 'medium',
      status: 'active',
      options: [],
      accepted_synonyms: [],
      blanks_config: [],
      ordering_items: [],
      diagram_config: {
        image_ref: RWY_2709_IMAGE_REF,
        zones: RWY_2709_ZONES,
        labels: RWY_2709_LABELS,
        answer: RWY_2709_ZONES.map((zone, i) => ({
          zone_id: zone.id,
          label_id: must(RWY_2709_LABELS[i], `label ${i}`).id,
        })),
      },
    })
    .select('id')
    .single()
  if (error) throw new Error(`seed question: ${error.message}`)
  return { questionId: question.id, subjectId: subject.id, topicId: topic.id }
}

async function startSession({ questionId, subjectId, topicId }: Seed): Promise<string> {
  const student = createClient(
    must(process.env.NEXT_PUBLIC_SUPABASE_URL, 'NEXT_PUBLIC_SUPABASE_URL'),
    must(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, 'NEXT_PUBLIC_SUPABASE_ANON_KEY'),
    { auth: { autoRefreshToken: false, persistSession: false } },
  )
  const { error: signInError } = await student.auth.signInWithPassword({
    email: TEST_EMAIL,
    password: TEST_PASSWORD,
  })
  if (signInError) throw new Error(`startSession sign in: ${signInError.message}`)
  const { data, error } = await student.rpc('start_quiz_session', {
    p_mode: 'quick_quiz',
    p_subject_id: subjectId,
    p_topic_id: topicId,
    p_question_ids: [questionId],
  })
  if (error) throw new Error(`startSession: ${error.message}`)
  if (typeof data !== 'string') throw new Error('startSession: no session id')
  return data
}

function artwork(page: Page) {
  return page.getByRole('img', { name: /rwy 27\/09 left-hand traffic pattern/i })
}

async function openDiagramQuestion(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport)
  await page.goto('/')
  await page.getByLabel('Email address').fill(TEST_EMAIL)
  await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL('**/app/dashboard', { timeout: 15_000 })
  const sessionId = await startSession(must(seed, 'seeded question'))
  await page.goto(`/app/quiz/session/${sessionId}`)
  await expect(artwork(page)).toBeVisible({ timeout: 15_000 })
}

/**
 * Screen geometry of each zone in the drawn picture and of the number badge that marks it.
 * One evaluation reads the live page, so a re-render cannot leave a stale element behind.
 */
async function measureMarkers(page: Page) {
  return artwork(page).evaluate(
    (picture, { zones, viewBox }) => {
      const matrix = (picture as unknown as SVGSVGElement).getScreenCTM()
      if (!matrix) throw new Error('the picture is not drawn')
      // A marker is decoration without a role: its number is found by text, beside the picture.
      const leaves = Array.from(picture.parentElement?.querySelectorAll('*') ?? []).filter(
        (element) => element.childElementCount === 0,
      )
      return zones.map((zone, i) => {
        const matches = leaves.filter((element) => element.textContent?.trim() === String(i + 1))
        const [element] = matches
        if (!element || matches.length !== 1)
          throw new Error(`badge ${i + 1}: found ${matches.length}`)
        const centre = new DOMPoint(
          (zone.x + zone.w / 2) * viewBox.width,
          (zone.y + zone.h / 2) * viewBox.height,
        ).matrixTransform(matrix)
        const badge = element.getBoundingClientRect()
        return {
          distance: Math.hypot(
            badge.x + badge.width / 2 - centre.x,
            badge.y + badge.height / 2 - centre.y,
          ),
          zoneHeight: zone.h * viewBox.height * matrix.d,
          badgeWidth: badge.width,
          badgeHeight: badge.height,
        }
      })
    },
    { zones: RWY_2709_ZONES, viewBox: VIEW_BOX },
  )
}

/** Waits until every badge is drawn, then holds the 1 px limit for the worst one. */
async function expectBadgesCentred(page: Page): Promise<void> {
  await expect(async () => {
    const markers = await measureMarkers(page)
    expect(Math.min(...markers.map((m) => m.badgeHeight))).toBeGreaterThan(0)
    expect(Math.max(...markers.map((m) => m.distance))).toBeLessThanOrEqual(1)
  }).toPass({ timeout: 5_000 })
}

test.describe('Diagram question markers', () => {
  test.beforeAll(async () => {
    await softDeleteMarkedQuestions()
    seed = await seedDiagramQuestion()
  })

  test.beforeEach(async () => {
    await cleanupStudentActiveSessions(TEST_EMAIL)
  })

  test.afterEach(async () => {
    await cleanupStudentActiveSessions(TEST_EMAIL)
  })

  test.afterAll(async () => {
    await softDeleteMarkedQuestions()
  })

  test('centres each number badge on its zone of the picture at 1280 px width', async ({
    page,
  }) => {
    await openDiagramQuestion(page, DESKTOP)

    await expectBadgesCentred(page)
  })

  test('centres each number badge on its zone of the picture at 390 px width', async ({ page }) => {
    await openDiagramQuestion(page, PHONE)

    // The badge is the round number, and here the zone is lower than it.
    await expect(async () => {
      const first = must((await measureMarkers(page))[0], 'first marker')
      expect(first.badgeHeight).toBeGreaterThan(0)
      expect(first.badgeWidth).toBeCloseTo(first.badgeHeight, 0)
      expect(first.zoneHeight).toBeLessThan(first.badgeHeight)
    }).toPass({ timeout: 5_000 })

    await expectBadgesCentred(page)
  })

  test('shows the diagram question at 390 px width without sideways scrolling', async ({
    page,
  }) => {
    await openDiagramQuestion(page, PHONE)

    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      )
      .toBeLessThanOrEqual(0)
  })
})
