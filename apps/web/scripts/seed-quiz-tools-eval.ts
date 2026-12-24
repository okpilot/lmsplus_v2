/**
 * Seed script for Quiz Tools manual evaluation (figure viewer, tools on question images).
 *
 * Creates:
 * - Egmont Aviation org, admin + student users, student enrolled (PPL_A + VFR_RT)
 * - The test chart uploaded to the public `question-images` bucket
 * - MET pool: 12 active questions QT-001..QT-012, each carrying the chart
 * - An ENABLED MET exam_config (10 questions) with one distribution limited to the QT topic
 * - An unconsumed internal-exam code QTEVAL77 (legacy no-sitting path)
 * - One saved quick_quiz (Saved tab, 5 questions, positioned on question 2)
 * - A VFR RT exam pool (via the e2e helper) whose questions carry the chart, plus
 *   one diagram_label question without an image
 *
 * Run this seed LAST (after seed-internal-exam-eval.ts). Re-run works without a db reset;
 * `pnpm supabase db reset` (repo root) first only gives a clean MET pool.
 * Updates the MET exam_config in place and resets the RT exam_config parts_config to {}.
 * Idempotent (safe to re-run).
 * Local Supabase stack only: every non-local URL is refused.
 * Usage: cd apps/web && npx tsx scripts/seed-quiz-tools-eval.ts
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { enrolStudent } from '@repo/db/enrol-students'
import { TEST_IDENTITY } from '@repo/db/test-identity'
import { createClient } from '@supabase/supabase-js'
import { config } from 'dotenv'
import { cleanupVfrRtPool, seedVfrRtPool } from '../e2e/redteam/helpers/seed-vfr-rt-pool'
import { isLocalSupabaseUrl, urlHostForLog } from './content-assertions'
import { findAuthUserIdByEmail } from './find-auth-user'
import { savedSessionDrifted } from './quiz-tools-seed-plan'

config({ path: resolve(__dirname, '../.env.local') })

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321'
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''

if (!SERVICE_ROLE_KEY) {
  console.error('Missing SUPABASE_SERVICE_ROLE_KEY in .env.local')
  process.exit(1)
}

if (!isLocalSupabaseUrl(SUPABASE_URL)) {
  console.error(`Refusing to seed against non-local Supabase URL: ${urlHostForLog(SUPABASE_URL)}`)
  process.exit(1)
}

const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const ADMIN_EMAIL = 'admin@lmsplus.local'
const ADMIN_PASSWORD = 'admin123!'
const STUDENT_EMAIL = 'student@lmsplus.local'
const STUDENT_PASSWORD = 'student123!'

const EXAM_CODE = 'QTEVAL77' // 8 chars from ABCDEFGHJKLMNPQRSTUVWXYZ23456789
const TOTAL_QUESTIONS = 10
const QUESTION_POOL = 12
const SAVED_QUESTIONS = 5
const SEED_MARKER = 'quiz-tools-eval'
const TOPIC_CODE = '050-QT'
const SUBTOPIC_CODE = '050-QT-01'
const CHART_FILE = 'fixtures/quiz-tools/test-chart-ec-90-001.png'
const CHART_PATH = 'quiz-tools/test-chart-ec-90-001.png'

type Ctx = { orgId: string; adminId: string; studentId: string; bankId: string; chartUrl: string }
type MetRefs = { subjectId: string; topicId: string; subtopicId: string }

async function createAuthUser(email: string, password: string): Promise<string> {
  const { data, error } = await db.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  })
  if (error && !error.message.includes('already been registered')) {
    throw new Error(`Auth user ${email}: ${error.message}`)
  }
  if (data?.user) return data.user.id

  const existingId = await findAuthUserIdByEmail(db, email)
  if (!existingId) throw new Error(`Cannot find user ${email}`)
  return existingId
}

async function ensureUser(id: string, orgId: string, email: string, role: 'admin' | 'student') {
  const { error } = await db.from('users').upsert(
    {
      id,
      organization_id: orgId,
      email,
      full_name: role === 'admin' ? 'Admin User' : 'Student User',
      role,
      ...(role === 'student' ? TEST_IDENTITY : {}),
    },
    { onConflict: 'id' },
  )
  if (error) throw new Error(`User row ${email}: ${error.message}`)
  if (role === 'student') await enrolStudent(db, { userId: id, orgId })
}

/** One bank per org (question_banks_organization_id_key): reuse it, restore it if soft-deleted. */
async function ensureBank(orgId: string, adminId: string): Promise<string> {
  const { data: existing, error: lookupErr } = await db
    .from('question_banks')
    .select('id, deleted_at')
    .eq('organization_id', orgId)
    .maybeSingle()
  if (lookupErr) throw new Error(`Bank lookup: ${lookupErr.message}`)
  if (existing) {
    if (existing.deleted_at !== null) {
      const { data: restored, error } = await db
        .from('question_banks')
        .update({ deleted_at: null, deleted_by: null })
        .eq('id', existing.id)
        .select('id')
      if (error) throw new Error(`Bank restore: ${error.message}`)
      if (!restored?.length) throw new Error('Bank restore: no rows updated')
    }
    return existing.id
  }
  const { data, error } = await db
    .from('question_banks')
    .insert({ organization_id: orgId, name: 'EASA PPL(A) QDB', created_by: adminId })
    .select('id')
    .single()
  if (error) throw new Error(`Bank: ${error.message}`)
  return data.id
}

/** Uploads the fixture chart to the public `question-images` bucket; returns its public URL. */
async function uploadChart(): Promise<string> {
  const buf = readFileSync(resolve(__dirname, CHART_FILE))
  const { error } = await db.storage
    .from('question-images')
    .upload(CHART_PATH, buf, { upsert: true, contentType: 'image/png' })
  if (error) throw new Error(`Chart upload (${CHART_PATH}): ${error.message}`)
  return db.storage.from('question-images').getPublicUrl(CHART_PATH).data.publicUrl
}

/** Restores a soft-deleted syllabus row (UNIQUE codes forbid inserting a twin). */
async function restoreSyllabusRow(
  table: 'easa_subjects' | 'easa_topics' | 'easa_subtopics',
  id: string,
  code: string,
): Promise<void> {
  const { data, error } = await db
    .from(table)
    .update({ deleted_at: null, deleted_by: null })
    .eq('id', id)
    .select('id')
  if (error) throw new Error(`${table} restore: ${error.message}`)
  if (!data?.length) throw new Error(`${table} restore: no rows updated`)
  console.log(`  Restored soft-deleted ${table} ${code}`)
}

async function ensureTopic(subjectId: string): Promise<string> {
  const { data: found, error: lookupErr } = await db
    .from('easa_topics')
    .select('id, deleted_at')
    .eq('subject_id', subjectId)
    .eq('code', TOPIC_CODE)
    .maybeSingle()
  if (lookupErr) throw new Error(`Topic lookup: ${lookupErr.message}`)
  if (found) {
    if (found.deleted_at !== null) await restoreSyllabusRow('easa_topics', found.id, TOPIC_CODE)
    return found.id
  }
  const { data, error } = await db
    .from('easa_topics')
    .insert({ subject_id: subjectId, code: TOPIC_CODE, name: 'Quiz tools figures', sort_order: 90 })
    .select('id')
    .single()
  if (error) throw new Error(`Topic: ${error.message}`)
  return data.id
}

async function ensureSubtopic(topicId: string): Promise<string> {
  const { data: found, error: lookupErr } = await db
    .from('easa_subtopics')
    .select('id, deleted_at')
    .eq('topic_id', topicId)
    .eq('code', SUBTOPIC_CODE)
    .maybeSingle()
  if (lookupErr) throw new Error(`Subtopic lookup: ${lookupErr.message}`)
  if (found) {
    if (found.deleted_at !== null)
      await restoreSyllabusRow('easa_subtopics', found.id, SUBTOPIC_CODE)
    return found.id
  }
  const { data, error } = await db
    .from('easa_subtopics')
    .insert({ topic_id: topicId, code: SUBTOPIC_CODE, name: 'Chart questions', sort_order: 1 })
    .select('id')
    .single()
  if (error) throw new Error(`Subtopic: ${error.message}`)
  return data.id
}

async function ensureMetRefs(): Promise<MetRefs> {
  const { data: found, error: lookupErr } = await db
    .from('easa_subjects')
    .select('id, deleted_at')
    .eq('code', '050')
    .maybeSingle()
  if (lookupErr) throw new Error(`Subject lookup: ${lookupErr.message}`)
  let subjectId: string
  if (found) {
    if (found.deleted_at !== null) await restoreSyllabusRow('easa_subjects', found.id, '050')
    subjectId = found.id
  } else {
    const { data, error } = await db
      .from('easa_subjects')
      .insert({ code: '050', name: 'Meteorology', short: 'MET', sort_order: 5 })
      .select('id')
      .single()
    if (error) throw new Error(`Subject: ${error.message}`)
    subjectId = data.id
  }
  const topicId = await ensureTopic(subjectId)
  return { subjectId, topicId, subtopicId: await ensureSubtopic(topicId) }
}

/** Inserts QT-001..QT-012 when missing; a re-run restores chart, status and refs. Returns ids in order. */
async function seedQuestions(ctx: Ctx, refs: MetRefs): Promise<string[]> {
  const ids: string[] = []
  for (let i = 1; i <= QUESTION_POOL; i++) {
    const num = `QT-${String(i).padStart(3, '0')}`
    const { data: existing, error: lookupErr } = await db
      .from('questions')
      .select('id')
      .eq('bank_id', ctx.bankId)
      .eq('question_number', num)
      .is('deleted_at', null)
      .limit(1)
    if (lookupErr) throw new Error(`Question lookup ${num}: ${lookupErr.message}`)
    const found = existing?.[0]
    if (found) {
      const { error } = await db
        .from('questions')
        .update({
          question_image_url: ctx.chartUrl,
          status: 'active',
          subject_id: refs.subjectId,
          topic_id: refs.topicId,
          subtopic_id: refs.subtopicId,
        })
        .eq('id', found.id)
      if (error) throw new Error(`Question image ${num}: ${error.message}`)
      ids.push(found.id)
      continue
    }
    const { data, error } = await db
      .from('questions')
      .insert({
        organization_id: ctx.orgId,
        bank_id: ctx.bankId,
        question_number: num,
        subject_id: refs.subjectId,
        topic_id: refs.topicId,
        subtopic_id: refs.subtopicId,
        question_text: `Quiz-tools eval question ${i}: read the chart. Which option is correct?`,
        question_image_url: ctx.chartUrl,
        options: [
          { id: 'a', text: 'Option A' },
          { id: 'b', text: 'Option B' },
          { id: 'c', text: 'Option C' },
          { id: 'd', text: 'Option D' },
        ],
        correct_option_id: 'b',
        explanation_text: 'Option B is correct for this eval question.',
        difficulty: 'medium',
        status: 'active',
        created_by: ctx.adminId,
      })
      .select('id')
      .single()
    if (error) throw new Error(`Question ${num}: ${error.message}`)
    ids.push(data.id)
  }
  return ids
}

async function findLiveConfig(ctx: Ctx, refs: MetRefs): Promise<string | null> {
  const { data: live, error: lookupErr } = await db
    .from('exam_configs')
    .select('id')
    .eq('organization_id', ctx.orgId)
    .eq('subject_id', refs.subjectId)
    .is('deleted_at', null)
    .maybeSingle()
  if (lookupErr) throw new Error(`Exam config lookup: ${lookupErr.message}`)
  return live?.id ?? null
}

async function updateConfigInPlace(id: string): Promise<void> {
  const { data, error } = await db
    .from('exam_configs')
    .update({
      enabled: true,
      total_questions: TOTAL_QUESTIONS,
      time_limit_seconds: 1800,
      pass_mark: 70,
    })
    .eq('id', id)
    .select('id')
  if (error) throw new Error(`Exam config update: ${error.message}`)
  if (!data?.length) throw new Error('Exam config update: no rows updated')
}

async function insertConfig(ctx: Ctx, refs: MetRefs): Promise<string> {
  const { data, error } = await db
    .from('exam_configs')
    .insert({
      organization_id: ctx.orgId,
      subject_id: refs.subjectId,
      enabled: true,
      total_questions: TOTAL_QUESTIONS,
      time_limit_seconds: 1800,
      pass_mark: 70,
    })
    .select('id')
    .single()
  if (error) throw new Error(`Exam config: ${error.message}`)
  return data.id
}

async function findFirstDistribution(cfgId: string, topicId: string): Promise<string | null> {
  const { data: dist, error: distLookupErr } = await db
    .from('exam_config_distributions')
    .select('id')
    .eq('exam_config_id', cfgId)
    .eq('topic_id', topicId)
    .is('subtopic_id', null)
    .order('id')
    .limit(1)
  if (distLookupErr) throw new Error(`Distribution lookup: ${distLookupErr.message}`)
  return dist?.[0]?.id ?? null
}

async function updateDistribution(id: string): Promise<void> {
  const { data, error } = await db
    .from('exam_config_distributions')
    .update({ question_count: TOTAL_QUESTIONS })
    .eq('id', id)
    .select('id')
  if (error) throw new Error(`Distribution update: ${error.message}`)
  if (!data?.length) throw new Error('Distribution update: no rows updated')
}

async function insertDistribution(cfgId: string, topicId: string): Promise<string> {
  const { data, error } = await db
    .from('exam_config_distributions')
    .insert({
      exam_config_id: cfgId,
      topic_id: topicId,
      subtopic_id: null,
      question_count: TOTAL_QUESTIONS,
    })
    .select('id')
    .single()
  if (error) throw new Error(`Distribution: ${error.message}`)
  return data.id
}

// exam_config_distributions has no deleted_at: hard delete by design (docs/database.md §3).
async function pruneDistributions(cfgId: string, keptId: string): Promise<void> {
  const { error: pruneErr } = await db
    .from('exam_config_distributions')
    .delete()
    .eq('exam_config_id', cfgId)
    .neq('id', keptId)
    .select('id')
  if (pruneErr) throw new Error(`Distribution prune: ${pruneErr.message}`)
}

async function ensureSingleDistribution(cfgId: string, topicId: string): Promise<void> {
  const existingId = await findFirstDistribution(cfgId, topicId)
  if (existingId) await updateDistribution(existingId)
  const keptId = existingId ?? (await insertDistribution(cfgId, topicId))
  await pruneDistributions(cfgId, keptId)
}

/**
 * Updates the live MET exam_config in place (a replaced config would trip exam_config_in_use
 * while a sitting entry exists) and leaves exactly one distribution on the QT topic.
 */
async function ensureExamConfig(ctx: Ctx, refs: MetRefs): Promise<string> {
  const liveId = await findLiveConfig(ctx, refs)
  if (liveId) await updateConfigInPlace(liveId)
  const cfgId = liveId ?? (await insertConfig(ctx, refs))
  await ensureSingleDistribution(cfgId, refs.topicId)
  return cfgId
}

async function seedExamCode(ctx: Ctx, subjectId: string): Promise<void> {
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
  const { error } = await db.from('internal_exam_codes').upsert(
    {
      code: EXAM_CODE,
      subject_id: subjectId,
      student_id: ctx.studentId,
      issued_by: ctx.adminId,
      organization_id: ctx.orgId,
      expires_at: expiresAt,
      consumed_at: null,
      consumed_session_id: null,
      voided_at: null,
      voided_by: null,
      void_reason: null,
      deleted_at: null,
    },
    { onConflict: 'code' },
  )
  if (error) throw new Error(`Internal exam code: ${error.message}`)
}

/** Clears the student's live sessions so uq_one_active_session_per_student never blocks a start. */
async function resetLiveSessions(studentId: string): Promise<void> {
  const { error } = await db
    .from('quiz_sessions')
    .update({ deleted_at: new Date().toISOString() })
    .eq('student_id', studentId)
    .is('ended_at', null)
    .is('deleted_at', null)
    .is('saved_at', null)
  if (error) throw new Error(`Session reset: ${error.message}`)
}

/** Clears the saved marker when the stored question ids drifted; returns false when the row is still current. */
async function discardIfDrifted(
  savedRow: { id: string; config: unknown },
  ids: string[],
): Promise<boolean> {
  const stored = (savedRow.config as { question_ids?: unknown } | null)?.question_ids
  if (!savedSessionDrifted(stored, ids)) return false
  // Clear the marker like discard_saved_quiz; the row stays soft-deleted history.
  const { data: cleared, error: clearErr } = await db
    .from('quiz_sessions')
    .update({ saved_at: null })
    .eq('id', savedRow.id)
    .select('id')
  if (clearErr) throw new Error(`Saved session discard: ${clearErr.message}`)
  if (!cleared?.length) throw new Error('Saved session discard: no rows updated')
  return true
}

async function findSavedRow(
  studentId: string,
): Promise<{ id: string; config: unknown } | undefined> {
  const { data: saved, error: lookupErr } = await db
    .from('quiz_sessions')
    .select('id, config')
    .eq('student_id', studentId)
    .not('saved_at', 'is', null)
    .eq('config->>seed', SEED_MARKER)
    .order('saved_at', { ascending: false })
    .limit(1)
  if (lookupErr) throw new Error(`Saved session lookup: ${lookupErr.message}`)
  return saved?.[0]
}

/** One saved quick_quiz (soft-deleted + saved_at) tagged with the seed marker. */
async function seedSavedSession(ctx: Ctx, subjectId: string, questionIds: string[]): Promise<void> {
  const ids = questionIds.slice(0, SAVED_QUESTIONS)
  const savedRow = await findSavedRow(ctx.studentId)
  if (savedRow && !(await discardIfDrifted(savedRow, ids))) {
    console.log('  Saved session: kept')
    return
  }
  const now = new Date().toISOString()
  const { error } = await db.from('quiz_sessions').insert({
    organization_id: ctx.orgId,
    student_id: ctx.studentId,
    mode: 'quick_quiz',
    subject_id: subjectId,
    total_questions: ids.length,
    config: { question_ids: ids, seed: SEED_MARKER },
    pinned_question_ids: [],
    current_index: 1,
    ended_at: null,
    deleted_at: now,
    saved_at: now,
  })
  if (error) throw new Error(`Saved session: ${error.message}`)
  console.log(
    savedRow ? '  Saved session: replaced (question ids drifted)' : '  Saved session: created',
  )
}

/** VFR RT exam pool via the e2e helper; the chart goes on Part 1/2/3 questions, not diagram_label. */
async function seedVfrRt(ctx: Ctx): Promise<{ withChart: number; diagram: number }> {
  // configCreated:false keeps the RT exam_config; the helper's 'reused via race' log is expected.
  await cleanupVfrRtPool({ admin: db, orgId: ctx.orgId, pool: { configCreated: false } })
  const pool = await seedVfrRtPool({ admin: db, orgId: ctx.orgId, adminUserId: ctx.adminId })
  const { data: reset, error: resetErr } = await db
    .from('exam_configs')
    .update({ parts_config: {} })
    .eq('id', pool.configId)
    .select('id')
  if (resetErr) throw new Error(`RT parts_config reset: ${resetErr.message}`)
  if (!reset?.length) throw new Error('RT parts_config reset: no rows updated')
  const ids = [...pool.saIds, ...pool.dfIds, ...pool.mcIds, ...pool.orderingIds]
  const { error } = await db
    .from('questions')
    .update({ question_image_url: ctx.chartUrl })
    .in('id', ids)
  if (error) throw new Error(`RT question images: ${error.message}`)
  return { withChart: ids.length, diagram: pool.diagramIds.length }
}

async function warnOnForeignQuestions(orgId: string, subjectId: string): Promise<void> {
  const { count, error } = await db
    .from('questions')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', orgId)
    .eq('subject_id', subjectId)
    .eq('status', 'active')
    .is('deleted_at', null)
    .or('question_number.is.null,question_number.not.like.QT-*')
  if (error) throw new Error(`Foreign question count: ${error.message}`)
  if (count) {
    console.warn(
      `  WARN: ${count} active MET questions without the chart in this org; study/quick quiz may draw them. Run after a fresh db reset.`,
    )
  }
}

async function seed() {
  console.log('Seeding Quiz Tools eval data...\n')

  const { data: org, error: orgErr } = await db
    .from('organizations')
    .upsert({ name: 'Egmont Aviation', slug: 'egmont-aviation' }, { onConflict: 'slug' })
    .select('id')
    .single()
  if (orgErr) throw new Error(`Org: ${orgErr.message}`)

  const adminId = await createAuthUser(ADMIN_EMAIL, ADMIN_PASSWORD)
  await ensureUser(adminId, org.id, ADMIN_EMAIL, 'admin')
  const studentId = await createAuthUser(STUDENT_EMAIL, STUDENT_PASSWORD)
  await ensureUser(studentId, org.id, STUDENT_EMAIL, 'student')

  const ctx: Ctx = {
    orgId: org.id,
    adminId,
    studentId,
    bankId: await ensureBank(org.id, adminId),
    chartUrl: await uploadChart(),
  }
  console.log(`  Chart: ${CHART_PATH} in question-images`)

  const refs = await ensureMetRefs()
  const questionIds = await seedQuestions(ctx, refs)
  console.log(`  MET questions: ${questionIds.length} (QT-*, all with the chart)`)
  await warnOnForeignQuestions(ctx.orgId, refs.subjectId)
  const cfgId = await ensureExamConfig(ctx, refs)
  console.log(`  Exam config: ${cfgId} (enabled, ${TOTAL_QUESTIONS}Q / 30min / 70%)`)
  await seedExamCode(ctx, refs.subjectId)
  await resetLiveSessions(studentId)
  await seedSavedSession(ctx, refs.subjectId, questionIds)
  const rt = await seedVfrRt(ctx)
  console.log(`  VFR RT: ${rt.withChart} questions with the chart, ${rt.diagram} diagram_label`)

  console.log('\n--- QUIZ TOOLS EVAL READY ---')
  console.log(`\nStudent login: ${STUDENT_EMAIL} / ${STUDENT_PASSWORD}`)
  console.log(`Admin login:   ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}`)
  console.log(`Internal exam code: ${EXAM_CODE}`)
  console.log('\nQuiz (study, quick quiz, discovery, mock exam, Saved tab): /app/quiz')
  console.log('Internal exam: /app/internal-exam')
  console.log('VFR RT (practice exam, diagram_label): /app/vfr-rt\n')
}

seed().catch((err) => {
  console.error('Seed failed:', err)
  process.exit(1)
})
