import { expect, type Page, test } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import {
  RWY_2709_IMAGE_REF,
  RWY_2709_VBH,
  RWY_2709_VBW,
} from '../app/app/quiz/session/_components/diagrams/rwy-2709-layout'
import { RWY_2709_LABELS, RWY_2709_ZONES } from '../scripts/rwy-2709-answer-key'
import { cleanupE2eDiagramQuestions, E2E_DIAGRAM_MARKER } from './helpers/diagram-question-cleanup'
import { must } from './helpers/narrow'
import {
  cleanupStudentActiveSessions,
  getAdminClient,
  TEST_EMAIL,
  TEST_PASSWORD,
} from './helpers/supabase'

// Each test signs in through the form: `settings.spec.ts` resets the password of this student,
// which revokes the saved session (see `vfr-rt-practice-report.spec.ts`).
test.use({ storageState: { cookies: [], origins: [] } })

const VIEW_BOX = { width: RWY_2709_VBW, height: RWY_2709_VBH }
const DESKTOP = { width: 1280, height: 800 }
const PHONE = { width: 390, height: 844 }
const SMALL_PHONE = { width: 320, height: 640 }
const WIDTHS = [DESKTOP, PHONE, SMALL_PHONE]

// The legs of the circuit in flight order, from start to end, in viewBox units.
const LEGS = [
  { name: 'upwind', from: { x: 64, y: 13.5 }, to: { x: 16, y: 13.5 } },
  { name: 'crosswind', from: { x: 16, y: 13.5 }, to: { x: 16, y: 79.2 } },
  { name: 'downwind', from: { x: 16, y: 79.2 }, to: { x: 144, y: 79.2 } },
  { name: 'base', from: { x: 144, y: 79.2 }, to: { x: 144, y: 13.5 } },
  { name: 'final', from: { x: 144, y: 13.5 }, to: { x: 96, y: 13.5 } },
]

type Point = { x: number; y: number }

type Seed = { questionId: string; subjectId: string; topicId: string }
let seed: Seed | undefined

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
      question_text: `${E2E_DIAGRAM_MARKER} Label the traffic pattern.`,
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

/** Screen geometry of the direction arrows, the round number badges and the ends of the legs. */
async function measureArrows(page: Page) {
  return artwork(page).evaluate(
    (picture, { legs, badgeCount }) => {
      const matrix = (picture as unknown as SVGSVGElement).getScreenCTM()
      if (!matrix) throw new Error('the picture is not drawn')
      const screen = (point: { x: number; y: number }, by: DOMMatrix) => {
        const moved = new DOMPoint(point.x, point.y).matrixTransform(by)
        return { x: moved.x, y: moved.y }
      }
      // An arrow is decoration without a role or text: only its shape names it.
      const arrows = Array.from(picture.querySelectorAll('polygon')).map((polygon) => {
        const own = polygon.getScreenCTM()
        if (!own) throw new Error('an arrow is not drawn')
        return Array.from(polygon.points).map((point) => screen(point, own))
      })
      const leaves = Array.from(picture.parentElement?.querySelectorAll('*') ?? []).filter(
        (element) => element.childElementCount === 0,
      )
      const badges = Array.from({ length: badgeCount }, (_, i) => {
        const matches = leaves.filter((element) => element.textContent?.trim() === String(i + 1))
        const [element] = matches
        if (!element || matches.length !== 1)
          throw new Error(`badge ${i + 1}: found ${matches.length}`)
        const box = element.getBoundingClientRect()
        return {
          number: i + 1,
          x: box.x + box.width / 2,
          y: box.y + box.height / 2,
          radius: box.width / 2,
        }
      })
      return {
        arrows,
        badges,
        legs: legs.map((leg) => ({
          name: leg.name,
          from: screen(leg.from, matrix),
          to: screen(leg.to, matrix),
        })),
      }
    },
    { legs: LEGS, badgeCount: RWY_2709_ZONES.length },
  )
}

function centreOf(points: Point[]): Point {
  return {
    x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
    y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
  }
}

/** Position of a point against the line from `from` to `to`: along it and beside it, in px. */
function against(point: Point, from: Point, to: Point) {
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  const ux = (to.x - from.x) / length
  const uy = (to.y - from.y) / length
  return {
    along: (point.x - from.x) * ux + (point.y - from.y) * uy,
    beside: Math.abs((point.y - from.y) * ux - (point.x - from.x) * uy),
    length,
  }
}

/** Distance from a point to a filled triangle; 0 when the point is inside. */
function distanceToTriangle(point: Point, corners: Point[]): number {
  const edges = corners.map((from, i) => {
    const to = must(corners[(i + 1) % corners.length], 'next corner')
    return { from, to }
  })
  const sides = edges.map(({ from, to }) =>
    Math.sign((to.x - from.x) * (point.y - from.y) - (to.y - from.y) * (point.x - from.x)),
  )
  if (sides.every((side) => side >= 0) || sides.every((side) => side <= 0)) return 0
  return Math.min(
    ...edges.map(({ from, to }) => {
      const { along, length } = against(point, from, to)
      const t = Math.min(1, Math.max(0, along / length))
      return Math.hypot(
        point.x - from.x - t * (to.x - from.x),
        point.y - from.y - t * (to.y - from.y),
      )
    }),
  )
}

async function expectArrowsClearOfBadges(page: Page): Promise<void> {
  await expect(async () => {
    const { arrows, badges } = await measureArrows(page)
    expect(arrows.map((corners) => corners.length)).toEqual([3, 3, 3, 3, 3])
    expect(Math.min(...badges.map((badge) => badge.radius))).toBeGreaterThan(0)
    const covered = badges.flatMap((badge) =>
      arrows
        .filter((corners) => distanceToTriangle(badge, corners) < badge.radius)
        .map(() => `badge ${badge.number} covers an arrow`),
    )
    expect(covered).toEqual([])
  }).toPass({ timeout: 5_000 })
}

/** The leg has one arrow on its line, between its ends, with the tip in the direction of flight. */
async function expectAnArrowOnEachLeg(page: Page): Promise<void> {
  await expect(async () => {
    const { arrows, legs } = await measureArrows(page)
    expect(arrows).toHaveLength(5)
    const found = legs.map(({ name, from, to }) => {
      const onLeg = arrows.filter((corners) => {
        const { along, beside, length } = against(centreOf(corners), from, to)
        return beside <= 1 && along > 0 && along < length
      })
      const corners = (onLeg[0] ?? [])
        .map((corner) => against(corner, from, to))
        .sort((a, b) => b.along - a.along)
      const [tip, left, right] = corners
      const pointsForward =
        tip !== undefined &&
        left !== undefined &&
        right !== undefined &&
        tip.beside <= 1 &&
        Math.abs(left.along - right.along) <= 1 &&
        tip.along - left.along > 1
      return { name, arrows: onLeg.length, pointsForward }
    })
    expect(found).toEqual(LEGS.map(({ name }) => ({ name, arrows: 1, pointsForward: true })))
  }).toPass({ timeout: 5_000 })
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
    await cleanupE2eDiagramQuestions()
    seed = await seedDiagramQuestion()
  })

  test.beforeEach(async () => {
    await cleanupStudentActiveSessions(TEST_EMAIL)
  })

  test.afterEach(async () => {
    await cleanupStudentActiveSessions(TEST_EMAIL)
  })

  test.afterAll(async () => {
    await cleanupE2eDiagramQuestions()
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

  test('centres each number badge on its zone of the picture at 320 px width', async ({ page }) => {
    await openDiagramQuestion(page, SMALL_PHONE)

    await expectBadgesCentred(page)
  })

  for (const viewport of WIDTHS) {
    test(`keeps each direction arrow clear of the number badges at ${viewport.width} px width`, async ({
      page,
    }) => {
      await openDiagramQuestion(page, viewport)

      await expectArrowsClearOfBadges(page)
    })

    test(`shows one arrow on each leg pointing in the direction of flight at ${viewport.width} px width`, async ({
      page,
    }) => {
      await openDiagramQuestion(page, viewport)

      await expectAnArrowOnEachLeg(page)
    })
  }

  for (const viewport of [PHONE, SMALL_PHONE]) {
    test(`shows the diagram question at ${viewport.width} px width without sideways scrolling`, async ({
      page,
    }) => {
      await openDiagramQuestion(page, viewport)

      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
        )
        .toBeLessThanOrEqual(0)
    })
  }
})
