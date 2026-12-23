import { enrolStudent } from '@repo/db/enrol-students'
import { confirmTestIdentity } from '@repo/db/test-identity'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { CURRENT_PRIVACY_VERSION, CURRENT_TOS_VERSION } from '../../lib/consent/versions'
import { findAuthUserByEmail, resetPasswordIfDrifted } from './auth-users'
import { embedOne } from './narrow'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321'
const SERVICE_ROLE_KEY_ENV = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!SERVICE_ROLE_KEY_ENV) throw new Error('SUPABASE_SERVICE_ROLE_KEY is required for E2E tests')
const SERVICE_ROLE_KEY: string = SERVICE_ROLE_KEY_ENV

export const TEST_EMAIL = 'e2e-test@lmsplus.local'
export const TEST_PASSWORD = 'e2e-test-password-2026!'

// Separate user for login.spec — avoids invalidating the shared session
// via Supabase refresh token rotation when both tests sign in as the same user
export const LOGIN_TEST_EMAIL = 'e2e-login-test@lmsplus.local'
export const LOGIN_TEST_PASSWORD = 'e2e-login-test-password-2026!'

// Separate user for internal-exam specs in the admin-e2e project. The regular
// e2e project's specs run first and rotate `e2e/.auth/user.json`'s session via
// @supabase/ssr refresh, deleting the auth.sessions row referenced by the saved
// access_token. By the time admin-e2e specs spawn a student context from
// user.json, gotrue rejects the token (session_id no longer exists). Same
// rationale as LOGIN_TEST_EMAIL above.
export const INTERNAL_EXAM_STUDENT_EMAIL = 'e2e-internal-exam@lmsplus.local'
export const INTERNAL_EXAM_STUDENT_PASSWORD = 'e2e-internal-exam-password-2026!'

export function getAdminClient() {
  return createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

/** Seed consent records so the consent gate doesn't block E2E tests. */
export async function ensureConsentRecords(
  admin: ReturnType<typeof getAdminClient>,
  userId: string,
) {
  const { data: tosRows, error: tosError } = await admin
    .from('user_consents')
    .select('document_type')
    .eq('user_id', userId)
    .eq('accepted', true)
    .eq('document_type', 'terms_of_service')
    .eq('document_version', CURRENT_TOS_VERSION)
  if (tosError) throw new Error(`ensureConsentRecords: TOS query failed: ${tosError.message}`)

  const { data: privacyRows, error: privacyError } = await admin
    .from('user_consents')
    .select('document_type')
    .eq('user_id', userId)
    .eq('accepted', true)
    .eq('document_type', 'privacy_policy')
    .eq('document_version', CURRENT_PRIVACY_VERSION)
  if (privacyError)
    throw new Error(`ensureConsentRecords: privacy query failed: ${privacyError.message}`)

  const existingTypes = new Set([
    ...(tosRows ?? []).map((r: { document_type: string }) => r.document_type),
    ...(privacyRows ?? []).map((r: { document_type: string }) => r.document_type),
  ])

  const toInsert = []
  if (!existingTypes.has('terms_of_service')) {
    toInsert.push({
      user_id: userId,
      document_type: 'terms_of_service',
      document_version: CURRENT_TOS_VERSION,
      accepted: true,
    })
  }
  if (!existingTypes.has('privacy_policy')) {
    toInsert.push({
      user_id: userId,
      document_type: 'privacy_policy',
      document_version: CURRENT_PRIVACY_VERSION,
      accepted: true,
    })
  }

  if (toInsert.length > 0) {
    const { error } = await admin.from('user_consents').insert(toInsert)
    if (error) throw new Error(`ensureConsentRecords: ${error.message}`)
  }
}

/** Ensure the E2E test user exists in the Egmont Aviation org (which has seeded questions). */
export async function ensureTestUser() {
  const admin = getAdminClient()

  // Use the existing org that has seeded questions
  const { data: org, error: orgError } = await admin
    .from('organizations')
    .select('id')
    .eq('slug', 'egmont-aviation')
    .single()

  if (orgError) throw new Error(`ensureTestUser org lookup: ${orgError.message}`)
  if (!org) throw new Error('Egmont Aviation org not found — run question import first')
  const orgId = org.id

  // Check if auth user exists
  const existingAuth = await findAuthUserByEmail(admin, TEST_EMAIL)

  let userId: string
  if (existingAuth) {
    userId = existingAuth.id
    await resetPasswordIfDrifted(admin, {
      id: userId,
      email: TEST_EMAIL,
      password: TEST_PASSWORD,
      tag: 'ensureTestUser',
    })
  } else {
    const { data: authData, error: authError } = await admin.auth.admin.createUser({
      email: TEST_EMAIL,
      password: TEST_PASSWORD,
      email_confirm: true,
    })
    if (authError) throw new Error(`ensureTestUser auth: ${authError.message}`)
    userId = authData.user.id
  }

  // Ensure public.users row exists in the correct org
  const { data: userRow, error: userRowError } = await admin
    .from('users')
    .select('id, organization_id')
    .eq('id', userId)
    .single()

  // PGRST116 = "no rows found" which is expected for new users
  if (userRowError && userRowError.code !== 'PGRST116') {
    throw new Error(`ensureTestUser user lookup: ${userRowError.message}`)
  }

  if (!userRow) {
    const { error: userError } = await admin.from('users').insert({
      id: userId,
      organization_id: orgId,
      email: TEST_EMAIL,
      full_name: 'E2E Test Student',
      role: 'student',
    })
    if (userError) throw new Error(`ensureTestUser public: ${userError.message}`)
  } else if (userRow.organization_id !== orgId) {
    // Move user to the correct org
    const { error: updateError } = await admin
      .from('users')
      .update({ organization_id: orgId })
      .eq('id', userId)
    if (updateError) throw new Error(`ensureTestUser update org: ${updateError.message}`)
  }

  await confirmTestIdentity(admin, userId)
  await enrolStudent(admin, { userId, orgId })
  await ensureConsentRecords(admin, userId)
  return { orgId, userId }
}

/** Ensure a separate login-test user exists (used by login.spec to avoid session invalidation). */
export async function ensureLoginTestUser() {
  const admin = getAdminClient()

  const { data: org, error: orgError } = await admin
    .from('organizations')
    .select('id')
    .eq('slug', 'egmont-aviation')
    .single()

  if (orgError || !org) throw new Error(`ensureLoginTestUser org lookup: ${orgError?.message}`)
  const orgId = org.id

  const existingAuth = await findAuthUserByEmail(admin, LOGIN_TEST_EMAIL)

  let userId: string
  if (existingAuth) {
    userId = existingAuth.id
    // This reset revokes every existing session for this account. Never call this once
    // that account's storageState has been written.
    const { error: resetError } = await admin.auth.admin.updateUserById(userId, {
      password: LOGIN_TEST_PASSWORD,
    })
    if (resetError) throw new Error(`ensureLoginTestUser reset password: ${resetError.message}`)
  } else {
    const { data: authData, error: authError } = await admin.auth.admin.createUser({
      email: LOGIN_TEST_EMAIL,
      password: LOGIN_TEST_PASSWORD,
      email_confirm: true,
    })
    if (authError) throw new Error(`ensureLoginTestUser auth: ${authError.message}`)
    userId = authData.user.id
  }

  const { data: userRow, error: userRowError } = await admin
    .from('users')
    .select('id, organization_id')
    .eq('id', userId)
    .single()

  if (userRowError && userRowError.code !== 'PGRST116') {
    throw new Error(`ensureLoginTestUser user lookup: ${userRowError.message}`)
  }

  if (!userRow) {
    const { error: userError } = await admin.from('users').insert({
      id: userId,
      organization_id: orgId,
      email: LOGIN_TEST_EMAIL,
      full_name: 'E2E Login Test Student',
      role: 'student',
    })
    if (userError) throw new Error(`ensureLoginTestUser public: ${userError.message}`)
  } else if (userRow.organization_id !== orgId) {
    // Move user to the correct org (mirrors ensureTestUser pattern)
    const { error: updateError } = await admin
      .from('users')
      .update({ organization_id: orgId })
      .eq('id', userId)
    if (updateError) throw new Error(`ensureLoginTestUser update org: ${updateError.message}`)
  }

  await confirmTestIdentity(admin, userId)
  await enrolStudent(admin, { userId, orgId })
  await ensureConsentRecords(admin, userId)
  return { orgId, userId }
}

/** Ensure a separate internal-exam student exists (used by admin-e2e/internal-exam-* specs). */
export async function ensureInternalExamStudentUser() {
  const admin = getAdminClient()

  const { data: org, error: orgError } = await admin
    .from('organizations')
    .select('id')
    .eq('slug', 'egmont-aviation')
    .single()

  if (orgError || !org)
    throw new Error(`ensureInternalExamStudentUser org lookup: ${orgError?.message}`)
  const orgId = org.id

  const existingAuth = await findAuthUserByEmail(admin, INTERNAL_EXAM_STUDENT_EMAIL)

  let userId: string
  if (existingAuth) {
    userId = existingAuth.id
    // This reset revokes every existing session for this account. Never call this once
    // that account's storageState (e2e/.auth/internal-exam-student.json) has been written.
    const { error: resetError } = await admin.auth.admin.updateUserById(userId, {
      password: INTERNAL_EXAM_STUDENT_PASSWORD,
    })
    if (resetError)
      throw new Error(`ensureInternalExamStudentUser reset password: ${resetError.message}`)
  } else {
    const { data: authData, error: authError } = await admin.auth.admin.createUser({
      email: INTERNAL_EXAM_STUDENT_EMAIL,
      password: INTERNAL_EXAM_STUDENT_PASSWORD,
      email_confirm: true,
    })
    if (authError) throw new Error(`ensureInternalExamStudentUser auth: ${authError.message}`)
    userId = authData.user.id
  }

  const { data: userRow, error: userRowError } = await admin
    .from('users')
    .select('id, organization_id')
    .eq('id', userId)
    .single()

  if (userRowError && userRowError.code !== 'PGRST116') {
    throw new Error(`ensureInternalExamStudentUser user lookup: ${userRowError.message}`)
  }

  if (!userRow) {
    const { error: userError } = await admin.from('users').insert({
      id: userId,
      organization_id: orgId,
      email: INTERNAL_EXAM_STUDENT_EMAIL,
      full_name: 'E2E Internal Exam Student',
      role: 'student',
    })
    if (userError) throw new Error(`ensureInternalExamStudentUser public: ${userError.message}`)
  } else if (userRow.organization_id !== orgId) {
    const { error: updateError } = await admin
      .from('users')
      .update({ organization_id: orgId })
      .eq('id', userId)
    if (updateError)
      throw new Error(`ensureInternalExamStudentUser update org: ${updateError.message}`)
  }

  await confirmTestIdentity(admin, userId)
  await enrolStudent(admin, { userId, orgId })
  await ensureConsentRecords(admin, userId)
  return { orgId, userId }
}

/**
 * Force-end any active internal-exam session that the dedicated student left
 * open from a prior test: legacy codes are voided via the audited admin RPC, sitting-code
 * sessions are ended directly.
 *
 * Why this exists: tests that exercise mid-session behavior (resume, void, etc.)
 * don't always submit before exiting, so quiz_sessions rows survive with
 * ended_at IS NULL. The next test's start_internal_exam_session then raises
 * 'active_session_exists', the modal renders the inline error, and the redirect
 * never fires — see issue #587 for the full repro.
 *
 * Legacy codes go through `void_internal_exam_code(p_code_id, p_reason)`, the same
 * SECURITY DEFINER path the admin "Void" button uses: writes the audit event, sets
 * ended_at and voided_at (no score, no grading), and voids the code.
 *
 * Last step: soft-deletes the student's remaining legacy codes
 * (sitting_entry_id IS NULL) so none leaks into the next spec.
 */
export async function cleanupInternalExamStudentActiveSessions(
  adminAuthedClient: SupabaseClient,
): Promise<void> {
  const admin = getAdminClient()

  const { data: studentRow, error: studentError } = await admin
    .from('users')
    .select('id')
    .eq('email', INTERNAL_EXAM_STUDENT_EMAIL)
    .maybeSingle()
  if (studentError)
    throw new Error(`cleanupInternalExamStudentActiveSessions student: ${studentError.message}`)
  if (!studentRow) return

  // FK-hint syntax (`!`), not column-alias (`:`). The colon form silently
  // returns null on resolution failure; the hint form errors loudly. Project
  // memory: "PostgREST `:` vs `!` alias-vs-hint silent-null trap" — see
  // production pattern in lib/queries.ts where this same join uses `!`.
  const { data: codes, error: codesError } = await admin
    .from('internal_exam_codes')
    .select(
      'id, sitting_entry_id, consumed_session_id, quiz_sessions!consumed_session_id (ended_at)',
    )
    .eq('student_id', studentRow.id)
    .not('consumed_session_id', 'is', null)
    .is('voided_at', null)
    .is('deleted_at', null)
  if (codesError)
    throw new Error(`cleanupInternalExamStudentActiveSessions codes: ${codesError.message}`)

  const stale = (codes ?? []).filter(
    (row): row is typeof row & { consumed_session_id: string } =>
      row.consumed_session_id !== null && embedOne(row.quiz_sessions)?.ended_at == null,
  )

  // No early return on stale.length === 0: the practice/study-session discard
  // below must always run. Otherwise a leftover non-internal-exam session left
  // by a prior reports-separation run survives, defeating the cleanup #587 set
  // out to provide. The for-loop is a safe no-op when stale is empty.
  const failures: string[] = []
  const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e))
  for (const row of stale) {
    if (row.sitting_entry_id) {
      try {
        const { error: endError } = await admin
          .from('quiz_sessions')
          .update({ ended_at: new Date().toISOString(), passed: false })
          .eq('id', row.consumed_session_id)
          .is('ended_at', null)
          .select('id')
        if (endError) failures.push(`end session ${row.consumed_session_id}: ${endError.message}`)
      } catch (e) {
        failures.push(`end session ${row.consumed_session_id}: ${errMsg(e)}`)
      }
      continue
    }
    try {
      const { error } = await adminAuthedClient.rpc('void_internal_exam_code', {
        p_code_id: row.id,
        p_reason: 'e2e-cleanup',
      })
      if (error) failures.push(`void code ${row.id}: ${error.message}`)
    } catch (e) {
      failures.push(`void code ${row.id}: ${errMsg(e)}`)
    }
  }

  // Also discard any non-internal-exam sessions (practice/study) the student
  // left active in a prior reports-separation run. Same effect as the user
  // clicking the Discard button (soft-delete via deleted_at) — see
  // app/app/quiz/actions/discard.ts. The internal-exam student is dedicated to
  // this suite, so leftover practice sessions should never persist between runs.
  // Chain `.select('id')` per code-style.md §5 zero-row no-op rule — the
  // service-role UPDATE returns 200 OK with empty rows when the filter matches
  // nothing, which is a valid steady state (nothing to clean) but only safe to
  // treat as success if observable.
  const { data: discarded, error: discardError } = await admin
    .from('quiz_sessions')
    .update({ deleted_at: new Date().toISOString() })
    .eq('student_id', studentRow.id)
    .neq('mode', 'internal_exam')
    .is('ended_at', null)
    .is('deleted_at', null)
    .select('id')
  // The two steps are independent: a practice-discard failure must not skip the legacy-code
  // retirement, or the next spec inherits a live code.
  if (discardError) failures.push(`practice: ${discardError.message}`)
  if ((discarded?.length ?? 0) > 0) {
    console.log(
      `[cleanupInternalExamStudentActiveSessions] discarded ${discarded?.length} leftover practice/study session(s)`,
    )
  }
  try {
    await retireLegacyCodes(studentRow.id)
  } catch (e) {
    failures.push(`legacy codes: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (failures.length > 0) {
    throw new Error(`cleanupInternalExamStudentActiveSessions ${failures.join('; ')}`)
  }
}

/**
 * Soft-deletes the student's legacy codes (`sitting_entry_id IS NULL`). Sitting codes belong to
 * `cleanupE2eExamSittings`. Runs after the void loop so a redeemed code is voided first. Zero rows
 * is a valid steady state.
 */
async function retireLegacyCodes(studentId: string): Promise<void> {
  const admin = getAdminClient()
  const { data, error } = await admin
    .from('internal_exam_codes')
    .update({ deleted_at: new Date().toISOString() })
    .eq('student_id', studentId)
    .is('sitting_entry_id', null)
    .is('deleted_at', null)
    .select('id')
  if (error) {
    throw new Error(error.message)
  }
  if ((data?.length ?? 0) > 0) {
    console.log(
      `[cleanupInternalExamStudentActiveSessions] soft-deleted ${data?.length} legacy code(s)`,
    )
  }
}

/**
 * Soft-delete ALL active (ended_at IS NULL AND deleted_at IS NULL) quiz_sessions
 * for the student identified by `studentEmail`, across every mode.
 *
 * Why this exists (#1011): the single-active-session invariant (mig 136) lets a
 * student hold at most ONE active session. Specs that share a test student and
 * start a session without ending it leak an active row into the next test, whose
 * start RPC then raises `another_session_active` (or a direct admin INSERT of an
 * active session hits uq_one_active_session_per_student → 23505). Call this in a
 * `beforeEach` so each test starts from a clean, no-active-session baseline —
 * this covers both the start-RPC path and the direct-INSERT seeding path.
 *
 * Service-role soft-delete (not hard-delete): quiz_sessions has FK children and
 * the project rule is soft-delete via `deleted_at` (docs/security.md rule 6).
 * Chain `.select('id')` per code-style.md §5 zero-row no-op rule — zero active
 * sessions is a valid steady state, so only log when a row actually changed.
 */
export async function cleanupStudentActiveSessions(studentEmail: string): Promise<void> {
  const admin = getAdminClient()

  const { data: studentRow, error: studentError } = await admin
    .from('users')
    .select('id')
    .eq('email', studentEmail)
    .maybeSingle()
  if (studentError)
    throw new Error(
      `cleanupStudentActiveSessions student (${studentEmail}): ${studentError.message}`,
    )
  if (!studentRow) return

  const { data: discarded, error: discardError } = await admin
    .from('quiz_sessions')
    .update({ deleted_at: new Date().toISOString() })
    .eq('student_id', studentRow.id)
    .is('ended_at', null)
    .is('deleted_at', null)
    .select('id')
  if (discardError)
    throw new Error(
      `cleanupStudentActiveSessions discard (${studentEmail}): ${discardError.message}`,
    )
  if ((discarded?.length ?? 0) > 0) {
    console.log(
      `[cleanupStudentActiveSessions] soft-deleted ${discarded?.length} active session(s) for ${studentEmail}`,
    )
  }
}

/** Marker prefix used in `question_text` for E2E-created questions in admin-questions.spec.ts. */
export const E2E_ADMIN_Q_MARKER = '[E2E_ADMIN_Q]'

/**
 * Restore the questions table to a state where every internal-exam spec can
 * find ≥10 active questions in the seeded MET topic.
 *
 * Why this exists: admin-questions.spec.ts mutates shared seed state — its
 * "selects rows and performs bulk status change" test flips every visible row
 * to `status='draft'`, and its "creates a new question" test inserts a row that
 * persists. Within Playwright's `admin-e2e` project, admin-questions runs
 * alphabetically before internal-exam-*.spec.ts, so without restoration
 * `start_internal_exam_session` raises `insufficient_questions_for_exam` and
 * every internal-exam spec times out on `/app/quiz/session` redirect (issue
 * #587).
 *
 * Soft-delete (not hard-delete) for E2E-created questions: `student_responses`,
 * `quiz_session_answers`, `flagged_questions`, and `question_comments` all
 * carry FK references to `questions(id)`. Hard DELETE risks FK violations;
 * the project rule is soft-delete via `deleted_at` regardless. Same row-volume
 * outcome since CI starts from a fresh DB.
 *
 * Difficulty is intentionally NOT restored — local dev seeds (e.g.
 * seed-quiz-setup-eval.ts) intentionally vary difficulty per question, and
 * the edit test's `difficulty='hard'` leak does not break any downstream spec.
 */
export async function restoreSeededQuestionsState(): Promise<void> {
  const admin = getAdminClient()

  const { data: org, error: orgError } = await admin
    .from('organizations')
    .select('id')
    .eq('slug', 'egmont-aviation')
    .single()
  if (orgError || !org)
    throw new Error(`restoreSeededQuestionsState org lookup: ${orgError?.message}`)

  // Soft-delete any E2E-created question rows so they don't accumulate during
  // a spec run. Marker lives in question_text (the create test fills it; no
  // question_number input exists on the form). Brackets and underscores in
  // `[E2E_ADMIN_Q]` are literal in PostgreSQL LIKE — neither is a wildcard
  // metacharacter (only `%` and `_` outside brackets are), so this is a
  // literal-prefix match. Zero-row no-op rule §5: chain .select('id') and
  // treat empty as a valid steady state — only log when a row actually
  // changed so the helper stays quiet on filter-only tests.
  const { data: deleted, error: deleteError } = await admin
    .from('questions')
    .update({ deleted_at: new Date().toISOString() })
    .eq('organization_id', org.id)
    .like('question_text', `${E2E_ADMIN_Q_MARKER}%`)
    .is('deleted_at', null)
    .select('id')
  if (deleteError) throw new Error(`restoreSeededQuestionsState delete: ${deleteError.message}`)
  if ((deleted?.length ?? 0) > 0) {
    console.log(
      `[restoreSeededQuestionsState] soft-deleted ${deleted?.length} E2E-created question(s)`,
    )
  }

  // Reactivate any seeded question that the bulk-Deactivate test flipped to
  // 'draft'. Filter on `status != 'active'` so the UPDATE is a no-op when seed
  // state is already clean. .select('id') confirms the write actually landed.
  //
  // Scope note: this flips EVERY non-active, non-deleted question in the org
  // back to 'active' — there is no question_text prefix filter, intentionally,
  // because the bulk-Deactivate test selects all visible rows (seed + any
  // test-created). On CI this is exact-match safe (fresh DB → only seeded +
  // E2E-marker rows exist; the latter were soft-deleted above). On a shared
  // local dev DB, a manually-authored draft question in egmont-aviation would
  // be silently published by this UPDATE — accept that risk: this helper is
  // only ever called from admin-questions.spec.ts's afterEach, which a dev
  // running e2e specs has opted into.
  const { data: reactivated, error: reactivateError } = await admin
    .from('questions')
    .update({ status: 'active' })
    .eq('organization_id', org.id)
    .is('deleted_at', null)
    .neq('status', 'active')
    .select('id')
  if (reactivateError)
    throw new Error(`restoreSeededQuestionsState reactivate: ${reactivateError.message}`)
  if ((reactivated?.length ?? 0) > 0) {
    console.log(
      `[restoreSeededQuestionsState] reactivated ${reactivated?.length} seeded question(s)`,
    )
  }
}
