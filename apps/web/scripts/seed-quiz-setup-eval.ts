/**
 * Seed script for Quiz Setup Redesign manual evaluation (PR #272).
 *
 * Creates:
 * - Admin + Student users
 * - 3 EASA subjects with topics/subtopics and ~40 questions total
 * - Student response history (for "unseen" / "incorrect" filters)
 * - Flagged questions (for "flagged" filter)
 * - A saved quiz draft (for "Saved Quizzes" tab)
 *
 * Run AFTER `pnpm supabase db reset` (repo root).
 * Usage: cd apps/web && npx tsx scripts/seed-quiz-setup-eval.ts
 */

import { resolve } from 'node:path'
import { enrolStudent } from '@repo/db/enrol-students'
import { TEST_IDENTITY } from '@repo/db/test-identity'
import type { Database } from '@repo/db/types'
import { createClient } from '@supabase/supabase-js'
import { config } from 'dotenv'
import { isLocalSupabaseUrl, urlHostForLog } from './content-assertions'
import { findAuthUserIdByEmail } from './find-auth-user'

config({ path: resolve(__dirname, '../.env.local') })

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321'
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''

if (!SERVICE_ROLE_KEY) {
  console.error('Missing SUPABASE_SERVICE_ROLE_KEY in .env.local')
  process.exit(1)
}

const isLocal = isLocalSupabaseUrl(SUPABASE_URL)
if (!isLocal && !process.argv.includes('--force-remote')) {
  console.error(
    `Refusing to seed against non-local Supabase URL: ${urlHostForLog(SUPABASE_URL)}\nPass --force-remote to override.`,
  )
  process.exit(1)
}

const db = createClient<Database>(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const ADMIN_EMAIL = 'admin@lmsplus.local'
const ADMIN_PASSWORD = 'admin123!'
const STUDENT_EMAIL = 'student@lmsplus.local'
const STUDENT_PASSWORD = 'student123!'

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

// --- Syllabus data ---

type SubjectSeed = {
  code: string
  name: string
  short: string
  sortOrder: number
  topics: TopicSeed[]
}

type TopicSeed = {
  code: string
  name: string
  subtopics: { code: string; name: string; questionCount: number }[]
}

const SUBJECTS: SubjectSeed[] = [
  {
    code: '050',
    name: 'Meteorology',
    short: 'MET',
    sortOrder: 5,
    topics: [
      {
        code: '050-01',
        name: 'The Atmosphere',
        subtopics: [
          { code: '050-01-01', name: 'Composition, extent, vertical division', questionCount: 12 },
          { code: '050-01-02', name: 'Temperature', questionCount: 10 },
        ],
      },
      {
        code: '050-02',
        name: 'Wind',
        subtopics: [
          { code: '050-02-01', name: 'Definition and measurement of wind', questionCount: 10 },
          { code: '050-02-02', name: 'Primary cause of wind', questionCount: 9 },
        ],
      },
      {
        code: '050-03',
        name: 'Clouds and Precipitation',
        subtopics: [{ code: '050-03-01', name: 'Cloud formation and types', questionCount: 9 }],
      },
    ],
  },
  {
    code: '010',
    name: 'Air Law',
    short: 'ALW',
    sortOrder: 1,
    topics: [
      {
        code: '010-01',
        name: 'International Law',
        subtopics: [
          {
            code: '010-01-01',
            name: 'The Convention on International Civil Aviation',
            questionCount: 3,
          },
          { code: '010-01-02', name: 'ICAO Annexes', questionCount: 2 },
        ],
      },
      {
        code: '010-02',
        name: 'Airworthiness of Aircraft',
        subtopics: [{ code: '010-02-01', name: 'Certificate of Airworthiness', questionCount: 3 }],
      },
    ],
  },
  {
    code: '030',
    name: 'Flight Performance & Planning',
    short: 'FPP',
    sortOrder: 3,
    topics: [
      {
        code: '030-01',
        name: 'Mass and Balance',
        subtopics: [
          { code: '030-01-01', name: 'Loading limitations', questionCount: 4 },
          { code: '030-01-02', name: 'Centre of gravity', questionCount: 3 },
        ],
      },
      {
        code: '030-02',
        name: 'Performance',
        subtopics: [
          { code: '030-02-01', name: 'Take-off and landing performance', questionCount: 4 },
          { code: '030-02-02', name: 'Climb and cruise performance', questionCount: 3 },
        ],
      },
    ],
  },
]

const QUESTION_STEMS = [
  'Which of the following best describes',
  'What is the primary factor affecting',
  'In accordance with regulations, which statement is correct regarding',
  'The purpose of',
  'Which condition is most likely to result in',
  'What happens when',
  'The correct procedure for',
  'Which of the following is true about',
]

function makeQuestion(num: number, subtopicName: string) {
  const stem = QUESTION_STEMS[num % QUESTION_STEMS.length]
  // Image coverage for #863 (open-in-new-tab) and #864 (has-image filter):
  // ~1 in 3 questions carry a question image; ~1 in 5 also carry an explanation
  // image. The actual URL (a same-origin Supabase Storage object — the app's CSP
  // img-src forbids external hosts) is filled in at insert time from the uploaded
  // sample, so makeQuestion only decides WHICH questions get one.
  return {
    question_number: `QSE-${String(num).padStart(3, '0')}`,
    question_text: `${stem} ${subtopicName.toLowerCase()}?`,
    hasQuestionImage: num % 3 === 0,
    options: [
      { id: 'a', text: `Option A for Q${num}` },
      { id: 'b', text: `Option B for Q${num}` },
      { id: 'c', text: `Option C for Q${num}` },
      { id: 'd', text: `Option D for Q${num}` },
    ],
    // MC answer key now lives in its own REVOKE-gated column (#823, mig 111).
    correct_option_id: 'b',
    explanation_text: `Explanation for question ${num} about ${subtopicName}.`,
    hasExplanationImage: num % 5 === 0,
    difficulty: num % 3 === 0 ? 'hard' : num % 3 === 1 ? 'easy' : 'medium',
  }
}

/**
 * Uploads a sample SVG to the public `question-images` bucket and returns its
 * Storage public URL. Same-origin (http://127.0.0.1:54321/...), so the app's CSP
 * `img-src` allows it to render AND #863's open-in-new-tab works. Idempotent via
 * upsert. The two seeded variants (question vs explanation) differ only in label.
 */
async function uploadSampleImage(label: string, color: string): Promise<string> {
  // Escape interpolated values so the SVG stays well-formed. Both call sites pass
  // hardcoded literals today; this keeps the constraint explicit if a future caller
  // ever passes a config- or user-derived string.
  const esc = (s: string) => s.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420">
  <rect width="640" height="420" fill="${esc(color)}"/>
  <text x="320" y="210" font-family="sans-serif" font-size="40" fill="#ffffff"
    text-anchor="middle" dominant-baseline="middle">${esc(label)}</text>
</svg>`
  const path = `eval/${label.toLowerCase().replace(/\s+/g, '-')}.svg`
  const { error } = await db.storage
    .from('question-images')
    .upload(path, new Blob([svg], { type: 'image/svg+xml' }), {
      upsert: true,
      contentType: 'image/svg+xml',
    })
  if (error) throw new Error(`Sample image upload (${path}): ${error.message}`)
  const { data } = db.storage.from('question-images').getPublicUrl(path)
  return data.publicUrl
}

type DraftSeed = { studentId: string; orgId: string; questionIds: string[] }

/** The draft's original session: a parked (soft-deleted) quick_quiz. Resume reads its mode and subject. */
async function insertParkedSession(opts: DraftSeed & { subjectId: string }): Promise<string> {
  const { data, error } = await db
    .from('quiz_sessions')
    .insert({
      organization_id: opts.orgId,
      student_id: opts.studentId,
      mode: 'quick_quiz',
      subject_id: opts.subjectId,
      total_questions: opts.questionIds.length,
      config: { question_ids: opts.questionIds },
      deleted_at: new Date().toISOString(),
    })
    .select('id')
    .single()
  if (error || !data) throw new Error(`Draft session: ${error?.message ?? 'no row'}`)
  return data.id
}

/** Draft with two answered questions, positioned on the third. */
async function insertDraft(
  opts: DraftSeed & { sessionId: string; subject: { name: string; code: string } },
): Promise<void> {
  const [q1, q2] = opts.questionIds
  if (!q1 || !q2) throw new Error('Draft seed needs >= 2 questions with ids')
  const { error } = await db.from('quiz_drafts').insert({
    student_id: opts.studentId,
    organization_id: opts.orgId,
    session_config: {
      sessionId: opts.sessionId,
      subjectName: opts.subject.name,
      subjectCode: opts.subject.code,
      mode: 'quick_quiz',
    },
    question_ids: opts.questionIds,
    // DraftAnswer objects per isValidDraftAnswer (quiz-session-validators.ts) — bare
    // strings are skipped as malformed on load and the draft shows 0/N progress (#1119).
    answers: {
      [q1]: { selectedOptionId: 'b', responseTimeMs: 3000 },
      [q2]: { selectedOptionId: 'a', responseTimeMs: 4500 },
    },
    current_index: 2,
  })
  if (error) throw new Error(`Draft: ${error.message}`)
}

/**
 * Saved quiz draft resumable into a new session. Needs FIVE questions: `current_index: 2` needs at
 * least 3 ids to be in range, and checklist item 19 hardcodes "progress bar (2/5)". Resume clamps
 * the index (`resume-seed.ts`), so an out-of-range draft still resumes.
 */
async function seedSavedDraft(
  opts: DraftSeed & { subject: { id: string; name: string; code: string } },
): Promise<void> {
  if (opts.questionIds.length < 5) {
    throw new Error(`Draft seed needs >= 5 questions, got ${opts.questionIds.length}`)
  }
  // quiz_drafts has no unique key per student (mig 018): skip when this subject's draft exists.
  const { data: existingDraft, error: draftLookupErr } = await db
    .from('quiz_drafts')
    .select('id')
    .eq('student_id', opts.studentId)
    .contains('session_config', { subjectCode: opts.subject.code })
    .limit(1)
  if (draftLookupErr) throw new Error(`Draft lookup: ${draftLookupErr.message}`)
  if (existingDraft && existingDraft.length > 0) {
    console.log(`  Saved draft: already present (${opts.subject.name})`)
    return
  }
  const sessionId = await insertParkedSession({ ...opts, subjectId: opts.subject.id })
  await insertDraft({ ...opts, sessionId })
  console.log(
    `  Saved draft: ${opts.questionIds.length} questions, 2 answered (${opts.subject.name})`,
  )
}

async function seed() {
  console.log('Seeding Quiz Setup Redesign eval data...\n')

  // 1. Organization
  const { data: org, error: orgErr } = await db
    .from('organizations')
    .upsert({ name: 'Egmont Aviation', slug: 'egmont-aviation' }, { onConflict: 'slug' })
    .select('id')
    .single()
  if (orgErr) throw new Error(`Org: ${orgErr.message}`)
  console.log(`  Org: ${org.id}`)

  // 2. Users
  const adminId = await createAuthUser(ADMIN_EMAIL, ADMIN_PASSWORD)
  const { error: adminErr } = await db.from('users').upsert(
    {
      id: adminId,
      organization_id: org.id,
      email: ADMIN_EMAIL,
      full_name: 'Admin User',
      role: 'admin',
    },
    { onConflict: 'id' },
  )
  if (adminErr) throw new Error(`Admin: ${adminErr.message}`)
  console.log(`  Admin: ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}`)

  const studentId = await createAuthUser(STUDENT_EMAIL, STUDENT_PASSWORD)
  const { error: studentErr } = await db.from('users').upsert(
    {
      id: studentId,
      organization_id: org.id,
      email: STUDENT_EMAIL,
      full_name: 'Student User',
      role: 'student',
      ...TEST_IDENTITY,
    },
    { onConflict: 'id' },
  )
  if (studentErr) throw new Error(`Student: ${studentErr.message}`)
  await enrolStudent(db, { userId: studentId, orgId: org.id })
  console.log(`  Student: ${STUDENT_EMAIL} / ${STUDENT_PASSWORD}`)

  // 3. Question bank (find existing or insert)
  // One bank per org (question_banks_organization_id_key) — reuse whatever bank the org
  // already has regardless of name, so this seed composes with sibling eval seeds (#1119);
  // a soft-deleted bank is restored (the UNIQUE constraint covers deleted rows too).
  const { data: existingBank, error: bankLookupErr } = await db
    .from('question_banks')
    .select('id, deleted_at')
    .eq('organization_id', org.id)
    .maybeSingle()
  if (bankLookupErr) throw new Error(`Bank lookup: ${bankLookupErr.message}`)

  let bankId: string
  if (existingBank) {
    if (existingBank.deleted_at !== null) {
      const { data: restored, error: bankRestoreErr } = await db
        .from('question_banks')
        .update({ deleted_at: null, deleted_by: null })
        .eq('id', existingBank.id)
        .select('id')
      if (bankRestoreErr) throw new Error(`Bank restore: ${bankRestoreErr.message}`)
      if (!restored?.length) throw new Error('Bank restore: no rows updated')
    }
    bankId = existingBank.id
  } else {
    const { data: newBank, error: bankErr } = await db
      .from('question_banks')
      .insert({ organization_id: org.id, name: 'EASA PPL(A) QDB', created_by: adminId })
      .select('id')
      .single()
    if (bankErr) throw new Error(`Bank: ${bankErr.message}`)
    bankId = newBank.id
  }
  console.log(`  Bank: ${bankId}`)

  // 4. Subjects, topics, subtopics, questions
  let questionNum = 1
  const allQuestionIds: string[] = []
  // Captured on the first subject iterated, for the draft path in step 8.
  let firstSubjectId = ''
  let firstSubjectName = ''
  let firstSubjectCode = ''
  // Aliased to that subject's questionIdsForSubject array, so it fills as questions are inserted;
  // step 8 slices the first 5 into the draft.
  let firstSubjectQuestionIds: string[] = []

  // Upload the two sample images once; reuse their URLs across all image questions.
  const questionImageUrl = await uploadSampleImage('Question image', '#1d4ed8')
  const explanationImageUrl = await uploadSampleImage('Explanation image', '#047857')
  console.log('  Uploaded sample images to question-images bucket')

  for (const subj of SUBJECTS) {
    const { data: subject, error: subjErr } = await db
      .from('easa_subjects')
      .upsert(
        { code: subj.code, name: subj.name, short: subj.short, sort_order: subj.sortOrder },
        { onConflict: 'code' },
      )
      .select('id')
      .single()
    if (subjErr) throw new Error(`Subject ${subj.code}: ${subjErr.message}`)

    const questionIdsForSubject: string[] = []

    if (!firstSubjectId) {
      firstSubjectId = subject.id
      firstSubjectName = subj.name
      firstSubjectCode = subj.code
      firstSubjectQuestionIds = questionIdsForSubject
    }

    let subjectQCount = 0

    for (const top of subj.topics) {
      const { data: existingTopic, error: topicLookupErr } = await db
        .from('easa_topics')
        .select('id')
        .eq('subject_id', subject.id)
        .eq('code', top.code)
        .maybeSingle()
      if (topicLookupErr) throw new Error(`Topic ${top.code} lookup: ${topicLookupErr.message}`)

      let topicId: string
      if (existingTopic) {
        topicId = existingTopic.id
      } else {
        const { data: newTopic, error: topErr } = await db
          .from('easa_topics')
          .insert({
            subject_id: subject.id,
            code: top.code,
            name: top.name,
            sort_order: subj.topics.indexOf(top) + 1,
          })
          .select('id')
          .single()
        if (topErr) throw new Error(`Topic ${top.code}: ${topErr.message}`)
        topicId = newTopic.id
      }

      for (const sub of top.subtopics) {
        const { data: existingSub, error: subtopicLookupErr } = await db
          .from('easa_subtopics')
          .select('id')
          .eq('topic_id', topicId)
          .eq('code', sub.code)
          .maybeSingle()
        if (subtopicLookupErr)
          throw new Error(`Subtopic ${sub.code} lookup: ${subtopicLookupErr.message}`)

        let subtopicId: string
        if (existingSub) {
          subtopicId = existingSub.id
        } else {
          const { data: newSub, error: subErr } = await db
            .from('easa_subtopics')
            .insert({
              topic_id: topicId,
              code: sub.code,
              name: sub.name,
              sort_order: top.subtopics.indexOf(sub) + 1,
            })
            .select('id')
            .single()
          if (subErr) throw new Error(`Subtopic ${sub.code}: ${subErr.message}`)
          subtopicId = newSub.id
        }

        // Insert questions for this subtopic
        for (let i = 0; i < sub.questionCount; i++) {
          const q = makeQuestion(questionNum, sub.name)
          const { data: existingQ, error: qLookupErr } = await db
            .from('questions')
            .select('id')
            .eq('bank_id', bankId)
            .eq('question_number', q.question_number)
            .is('deleted_at', null)
            .maybeSingle()
          if (qLookupErr) throw new Error(`Q ${q.question_number} lookup: ${qLookupErr.message}`)

          let qRow: { id: string }
          if (existingQ) {
            qRow = existingQ
          } else {
            const { data: newQ, error: qErr } = await db
              .from('questions')
              .insert({
                organization_id: org.id,
                bank_id: bankId,
                question_number: q.question_number,
                subject_id: subject.id,
                topic_id: topicId,
                subtopic_id: subtopicId,
                question_text: q.question_text,
                question_image_url: q.hasQuestionImage ? questionImageUrl : null,
                options: q.options,
                correct_option_id: q.correct_option_id,
                explanation_text: q.explanation_text,
                explanation_image_url: q.hasExplanationImage ? explanationImageUrl : null,
                difficulty: q.difficulty,
                status: 'active',
                created_by: adminId,
              })
              .select('id')
              .single()
            if (qErr || !newQ) throw new Error(`Q ${q.question_number}: ${qErr?.message}`)
            qRow = newQ
          }
          allQuestionIds.push(qRow.id)
          questionIdsForSubject.push(qRow.id)
          questionNum++
          subjectQCount++
        }
      }
    }
    console.log(
      `  ${subj.short} (${subj.code}): ${subj.topics.length} topics, ${subjectQCount} questions`,
    )
  }

  console.log(`  Total questions: ${allQuestionIds.length}`)

  // 5. Student response history — answer first 10 questions (makes them "seen")
  //    Make some correct, some incorrect (for filter testing)
  const answeredIds = allQuestionIds.slice(0, 10)
  for (const [i, questionId] of answeredIds.entries()) {
    const isCorrect = i % 3 !== 0 // every 3rd answer is wrong
    // UNIQUE NULLS NOT DISTINCT (session_id, question_id, blank_index) rejects a second session-less row; look up first (second run).
    const { data: seenResp, error: seenErr } = await db
      .from('student_responses')
      .select('id')
      .eq('student_id', studentId)
      .eq('question_id', questionId)
      .is('session_id', null)
      .limit(1)
    if (seenErr) throw new Error(`Response ${i} lookup: ${seenErr.message}`)
    if (seenResp && seenResp.length > 0) continue
    const { error: respErr } = await db.from('student_responses').insert({
      organization_id: org.id,
      student_id: studentId,
      question_id: questionId,
      selected_option_id: isCorrect ? 'b' : 'a',
      is_correct: isCorrect,
      response_time_ms: 3000 + Math.floor(Math.random() * 5000),
    })
    if (respErr) throw new Error(`Response ${i}: ${respErr.message}`)
  }
  console.log(
    `  Student responses: ${answeredIds.length} (${answeredIds.filter((_, i) => i % 3 === 0).length} incorrect)`,
  )

  // 6. FSRS cards — track last_was_correct for the "incorrect" filter
  for (const [i, questionId] of answeredIds.entries()) {
    const isCorrect = i % 3 !== 0
    const { error: fsrsErr } = await db.from('fsrs_cards').upsert(
      {
        student_id: studentId,
        question_id: questionId,
        last_was_correct: isCorrect,
        state: isCorrect ? 'review' : 'learning',
        reps: 1,
      },
      { onConflict: 'student_id,question_id' },
    )
    if (fsrsErr) throw new Error(`FSRS card ${i}: ${fsrsErr.message}`)
  }
  console.log(`  FSRS cards: ${answeredIds.length}`)

  // 7. Flagged questions — flag 5 questions (mix of answered and unanswered)
  const flaggedIds = [
    ...answeredIds.slice(0, 2), // 2 that were answered
    ...allQuestionIds.slice(15, 18), // 3 that were NOT answered
  ]
  const now = new Date().toISOString()
  for (const qId of flaggedIds) {
    const { error: flagErr } = await db
      .from('flagged_questions')
      .upsert(
        { student_id: studentId, question_id: qId, flagged_at: now, deleted_at: null },
        { onConflict: 'student_id,question_id' },
      )
    if (flagErr) throw new Error(`Flag: ${flagErr.message}`)
  }
  console.log(`  Flagged questions: ${flaggedIds.length}`)

  // 8. Saved quiz draft — partially completed quiz on first subject
  await seedSavedDraft({
    studentId,
    orgId: org.id,
    subject: { id: firstSubjectId, name: firstSubjectName, code: firstSubjectCode },
    questionIds: firstSubjectQuestionIds.slice(0, 5),
  })

  // Done
  console.log(`
=== MANUAL EVAL READY ===

Branch:  feat/176-quiz-setup-redesign
Server:  http://localhost:3000

Admin:   ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}
Student: ${STUDENT_EMAIL} / ${STUDENT_PASSWORD}

CHECKLIST:
[ ] 1. Login as student → navigate to /app/quiz
[ ] 2. "New Quiz" tab is active by default
[ ] 3. Subject dropdown shows 3 subjects with question counts
[ ] 4. Select "Meteorology" → topic tree loads with 3 topics, 5 subtopics
[ ] 5. Topic tree: expand/collapse chevrons work for topics with subtopics
[ ] 6. Topic tree: "Select all" checkbox toggles all topics/subtopics
[ ] 7. Topic tree: uncheck a subtopic → parent auto-unchecks
[ ] 8. Topic tree: check all subtopics of a topic → parent auto-checks
[ ] 9. Question count slider adjusts (1 to max), preset buttons 10/25/50/All work
[ ] 10. Uncheck topics → slider max decreases, presets disable when > max
[ ] 11. Mode toggle: "Study" selected, "Exam" disabled with "Coming soon"
[ ] 12. Filter pills: "All questions" active by default
[ ] 13. Toggle "Unseen only" → count updates (should be fewer than total)
[ ] 14. Toggle "Incorrectly answered" → count updates (should show ~4)
[ ] 15. Toggle "Flagged" → count updates (should show 5)
[ ] 16. Multi-filter: select "Unseen" + "Flagged" → union count shown
[ ] 17. Select "All questions" → clears other filters
[ ] 18. Start quiz with filters → quiz session starts correctly
[ ] 19. Switch to "Saved Quizzes" tab → shows 1 draft with progress bar (2/5)
[ ] 20. Resume draft → navigates to /app/quiz/session with correct state
[ ] 21. Delete draft → draft disappears from list
[ ] 22. Switch subject → topic tree reloads, filters reset, count resets
[ ] 23. Edge: uncheck ALL topics → "Start Quiz" should be disabled or show 0
[ ] 24. Edge: start quiz with 0 matching questions → error message shown
[ ] 25. Login as admin → /app/quiz should work the same (admin can also quiz)
`)
}

seed().catch((err) => {
  console.error('Seed failed:', err)
  process.exit(1)
})
