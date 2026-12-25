// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
/**
 * E2E spec — Internal Exam: "Send email" pre-send state guard (red-team EC,
 * Server-Action/UI half — issue #915).
 *
 * The RPC layer (record_internal_exam_code_emailed) + integration tests already
 * pin the data-layer guard, including the "no audit row written for a stale
 * code" guarantee (#902). This spec pins the Server Action's pre-send UX guard
 * through the real admin UI: the state check in send-code-email.ts
 * (`if (consumedAt || voidedAt || isExpired) return 'Code is no longer active'`)
 * rejects a voided/expired code with a specific toast, BEFORE any email or audit
 * work.
 *
 * Scope note — why this spec does NOT assert email delivery or audit writes:
 * the audit row is only written after a SUCCESSFUL email send, and with no
 * RESEND_API_KEY resend.ts reports the send as sent outside production and fails in production
 * (CI: `pnpm start`, NODE_ENV=production, no key). Delivery is therefore
 * environment-dependent and not observable here; the no-email/no-audit guarantee
 * is owned by the RPC layer (#902). This UI spec's job is the state guard: a
 * stale code is rejected with "Code is no longer active", and an active code is
 * NOT rejected by that guard (the discrimination control below makes the two
 * negative tests non-vacuous — the rejection is caused by the code's state, not
 * by a broken button or a generically-failing action).
 *
 * Seed dependency: apps/web/scripts/seed-e2e.ts. Uses admin (admin@lmsplus.local)
 * and the dedicated internal-exam student fixture (e2e-internal-exam@lmsplus.local)
 * — see helpers/supabase.ts.
 *
 * Auth: admin storage state is the default for this admin-e2e spec. A
 * service-role client (getAdminClient) drives the row lookups and the
 * stale-state mutations.
 */

import { expect, type Page, test } from '@playwright/test'
import { ADMIN_TEST_EMAIL, signInAsAdmin } from './helpers/admin-supabase'
import { cleanupE2eExamSittings } from './helpers/exam-sitting-cleanup'
import { insertLegacyCodeFor, issueSittingCodeFor, seedSittingFor } from './helpers/sitting-code'
import {
  cleanupInternalExamStudentActiveSessions,
  getAdminClient,
  INTERNAL_EXAM_STUDENT_EMAIL,
} from './helpers/supabase'

test.use({ storageState: 'e2e/.auth/admin.json' })

const SUBJECT_LABEL_FRAGMENT = 'Meteorology'
const STALE_CODE_TOAST = 'Code is no longer active'

type AdminClient = ReturnType<typeof getAdminClient>

// Codes issued during the run, tracked for hermetic cleanup (§7 E2E rule). The
// codes belong to the shared INTERNAL_EXAM_STUDENT fixture — leaving active
// issued codes would pollute the downstream internal-exam-*.spec.ts specs.
const issuedCodeIds = new Set<string>()

/** Legacy code seeded, Codes tab open on its row (the page stays mounted while the test mutates the DB). */
async function openLegacyCodeRow(
  adminPage: Page,
  admin: AdminClient,
): Promise<{ codeId: string; code: string }> {
  const code = await insertLegacyCodeFor({
    studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
    subjectFragment: SUBJECT_LABEL_FRAGMENT,
  })
  const codeId = await lookupCodeId(admin, code)
  await adminPage.goto('/app/admin/internal-exams?tab=codes')
  await expect(adminPage.locator('tr', { hasText: code })).toBeVisible()
  return { codeId, code }
}

function sendButton(adminPage: Page, code: string) {
  return adminPage.locator('tr', { hasText: code }).getByRole('button', { name: /send email/i })
}

/** Resolve the issued code's row id by its (globally UNIQUE) code string. */
async function lookupCodeId(admin: AdminClient, code: string): Promise<string> {
  const { data, error } = await admin
    .from('internal_exam_codes')
    .select('id')
    .eq('code', code)
    .is('deleted_at', null)
    .maybeSingle<{ id: string }>()
  if (error) throw new Error(`lookupCodeId: ${error.message}`)
  if (!data?.id) throw new Error(`lookupCodeId: no row for code ${code}`)
  issuedCodeIds.add(data.id)
  return data.id
}

/** Resolve the E2E admin's user id — needed for the voided_by FK. */
async function lookupAdminUserId(admin: AdminClient): Promise<string> {
  const { data, error } = await admin
    .from('users')
    .select('id')
    .eq('email', ADMIN_TEST_EMAIL)
    .is('deleted_at', null)
    .maybeSingle<{ id: string }>()
  if (error) throw new Error(`lookupAdminUserId: ${error.message}`)
  if (!data?.id) throw new Error('lookupAdminUserId: no admin user')
  return data.id
}

async function softDeleteIssuedCodes(ids: Set<string>): Promise<void> {
  if (ids.size === 0) return
  try {
    const { data, error } = await getAdminClient()
      .from('internal_exam_codes')
      .update({ deleted_at: new Date().toISOString() })
      .in('id', [...ids])
      .select('id')
    if (error) throw new Error(error.message)
    if ((data?.length ?? 0) > 0) {
      console.log(`[cleanup] soft-deleted ${data?.length} internal exam code(s)`)
    }
  } finally {
    ids.clear()
  }
}

test.describe('internal exam — send-code-email pre-send state guard', () => {
  test.setTimeout(120_000)

  // Stale-session cleanup — see issue #587.
  test.beforeEach(async () => {
    const adminClient = await signInAsAdmin()
    await cleanupInternalExamStudentActiveSessions(adminClient)
    await cleanupE2eExamSittings()
  })

  // Hermeticity (§7) — soft-delete every code this spec issued so downstream internal-exam specs
  // don't inherit active/issued codes. Two steps, each with its own error slot: a failed sitting
  // teardown must not skip the code soft-delete, which is what keeps the shared fixture clean.
  test.afterEach(async () => {
    const errors: string[] = []
    try {
      await cleanupE2eExamSittings()
    } catch (e) {
      errors.push(`sittings cleanup: ${e instanceof Error ? e.message : String(e)}`)
    }
    try {
      await softDeleteIssuedCodes(issuedCodeIds)
    } catch (e) {
      errors.push(`code soft-delete: ${e instanceof Error ? e.message : String(e)}`)
    }
    if (errors.length > 0) throw new Error(errors.join('; '))
  })

  test('accepts an active code past the pre-send state guard', async ({ page: adminPage }) => {
    const admin = getAdminClient()
    const { code } = await openLegacyCodeRow(adminPage, admin)

    await sendButton(adminPage, code).click()

    // Discrimination control: an ACTIVE code must NOT be rejected by the state
    // guard. This makes the two stale-code tests non-vacuous — the rejection
    // there is caused by the code's state, not by a broken button. We assert the
    // action reached a post-guard terminal state (success outside
    // production, send-failure in production — CI has no key and runs production), and
    // never the stale-guard message.
    await expect(adminPage.getByText(/Code emailed to student|Failed to send email/)).toBeVisible({
      timeout: 10_000,
    })
    await expect(adminPage.getByText(STALE_CODE_TOAST)).toHaveCount(0)
  })

  test('rejects a voided code with "Code is no longer active"', async ({ page: adminPage }) => {
    const admin = getAdminClient()
    const adminUserId = await lookupAdminUserId(admin)

    const { codeId, code } = await openLegacyCodeRow(adminPage, admin)

    // Void the freshly issued code while the panel (and its Send button) is
    // still mounted. CHECK voided_pair_consistency requires BOTH columns.
    const { data: voided, error: voidErr } = await admin
      .from('internal_exam_codes')
      .update({ voided_at: new Date().toISOString(), voided_by: adminUserId })
      .eq('id', codeId)
      .select('id')
    if (voidErr) throw new Error(`void update: ${voidErr.message}`)
    if (!voided?.length) throw new Error('void update: no row affected')

    await sendButton(adminPage, code).click()

    await expect(adminPage.getByText(STALE_CODE_TOAST)).toBeVisible({ timeout: 10_000 })
  })

  test('rejects an expired code with "Code is no longer active"', async ({ page: adminPage }) => {
    const admin = getAdminClient()
    const { codeId, code } = await openLegacyCodeRow(adminPage, admin)

    // Expire the freshly issued code while the panel is still mounted.
    const { data: expired, error: expireErr } = await admin
      .from('internal_exam_codes')
      .update({ expires_at: new Date(Date.now() - 60_000).toISOString() })
      .eq('id', codeId)
      .select('id')
    if (expireErr) throw new Error(`expire update: ${expireErr.message}`)
    if (!expired?.length) throw new Error('expire update: no row affected')

    await sendButton(adminPage, code).click()

    await expect(adminPage.getByText(STALE_CODE_TOAST)).toBeVisible({ timeout: 10_000 })
  })

  test('a sitting code row has the email button', async ({ page: adminPage }) => {
    const { code } = await issueSittingCodeFor({
      studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
      subjectFragment: SUBJECT_LABEL_FRAGMENT,
    })
    await adminPage.goto('/app/admin/internal-exams?tab=codes')
    const row = adminPage.locator('tr', { hasText: code })
    await expect(row).toBeVisible()
    await expect(row.getByRole('link', { name: 'Sitting code' })).toBeVisible()
    await expect(row.getByRole('button', { name: /send email/i })).toHaveCount(1)
  })

  // Sent path only outside production; CI runs production with no key, so the same click
  // reports Failed there (header note above).
  test('bulk "Email codes" on a sitting reports the outcome, and a re-run emails nothing new', async ({
    page: adminPage,
  }) => {
    const { sittingId } = await seedSittingFor({
      studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
      subjectFragment: SUBJECT_LABEL_FRAGMENT,
      status: 'scheduled',
    })
    const emailAll = async () => {
      await adminPage.goto(`/app/admin/internal-exams/sittings/${sittingId}`)
      await adminPage.getByRole('button', { name: 'Email codes' }).click()
      await expect(
        adminPage.getByText('Email every unused code not yet emailed to its student.'),
      ).toBeVisible()
      await adminPage.getByRole('alertdialog').getByRole('button', { name: 'Email codes' }).click()
    }

    await emailAll()
    if (process.env.CI) {
      await expect(adminPage.getByText(/Failed 1/)).toBeVisible({ timeout: 15_000 })
    } else {
      await expect(adminPage.getByText(/Emailed 1/)).toBeVisible({ timeout: 15_000 })
      await emailAll()
      await expect(adminPage.getByText(/Emailed 0/)).toBeVisible({ timeout: 15_000 })
    }
  })

  // The exam row menu sits inside the collapsed person row.
  async function openExamMenu(page: Page, studentName: string) {
    await page.getByRole('button', { name: `Show exams for ${studentName}` }).click()
    const escaped = studentName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    await page.getByRole('button', { name: new RegExp(`^Actions for .+, ${escaped}$`) }).click()
  }

  // Local only: a successful send needs a non-production run (header note above).
  test('row "Send code" on a sitting emails one code, and the row then offers "Resend code" after a reload', async ({
    page: adminPage,
  }) => {
    // biome-ignore lint/suspicious/noSkippedTests: the CI build has no email transport, so no send succeeds there
    test.skip(!!process.env.CI, 'CI runs production, where a send without a key fails')
    const { sittingId, studentName } = await seedSittingFor({
      studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
      subjectFragment: SUBJECT_LABEL_FRAGMENT,
      status: 'scheduled',
    })
    const sittingUrl = new RegExp(`/app/admin/internal-exams/sittings/${sittingId}$`)
    await adminPage.goto(`/app/admin/internal-exams/sittings/${sittingId}`)
    await expect(adminPage).toHaveURL(sittingUrl)
    await openExamMenu(adminPage, studentName)
    await adminPage.getByRole('menuitem', { name: 'Send code' }).click()
    await expect(adminPage.getByText(`Code emailed to ${studentName}.`)).toBeVisible({
      timeout: 15_000,
    })

    await adminPage.reload()
    await expect(adminPage).toHaveURL(sittingUrl)
    await openExamMenu(adminPage, studentName)
    await expect(adminPage.getByRole('menuitem', { name: 'Resend code' })).toBeVisible()
    await expect(adminPage.getByRole('menuitem', { name: 'Send code', exact: true })).toHaveCount(0)
    await adminPage.keyboard.press('Escape')
    await expect(adminPage.getByText(/^Sent \d/)).toBeVisible()
  })

  test('a sitting code on a scheduled sitting shows "Waiting for start" and links to the sitting', async ({
    page: adminPage,
  }) => {
    const { code, sittingId } = await seedSittingFor({
      studentEmail: INTERNAL_EXAM_STUDENT_EMAIL,
      subjectFragment: SUBJECT_LABEL_FRAGMENT,
      status: 'scheduled',
    })
    if (code === null) throw new Error('no code seeded')
    await adminPage.goto('/app/admin/internal-exams?tab=codes')
    const row = adminPage.locator('tr', { hasText: code })
    await expect(row).toContainText('Waiting for start')
    await adminPage.reload()
    await expect(row).toContainText('Waiting for start')
    await row.getByRole('link', { name: 'Sitting code' }).click()
    await expect(adminPage).toHaveURL(
      new RegExp(`/app/admin/internal-exams/sittings/${sittingId}$`),
    )
  })
})
