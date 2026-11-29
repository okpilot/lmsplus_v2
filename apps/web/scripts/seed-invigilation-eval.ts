/**
 * Seed script for the #1778 invigilation manual evaluation (local only).
 *
 * Run AFTER `pnpm supabase db reset` AND `npx tsx scripts/seed-internal-exam-eval.ts`
 * (org + admin + student). Adds instructor1@lmsplus.local and:
 * - S-A: open today, instructor1
 * - S-B: open today, admin (never visible to instructor1)
 * - S-C: scheduled tomorrow, instructor1
 * - one closed yesterday, instructor1
 * - 26 past closed sittings, instructor1 (Past paging)
 *
 * Idempotent: re-running soft-deletes the sittings it created (marked via `permitted_materials`).
 * Refuses a non-local Supabase URL.
 * Usage: cd apps/web && npx tsx scripts/seed-invigilation-eval.ts
 */

import { resolve } from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { config } from 'dotenv'

config({ path: resolve(__dirname, '../.env.local') })

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321'
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''

if (!SERVICE_ROLE_KEY) {
  console.error('Missing SUPABASE_SERVICE_ROLE_KEY in .env.local')
  process.exit(1)
}

function isLocalSupabaseUrl(raw: string): boolean {
  try {
    const url = new URL(raw)
    return url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)
  } catch {
    return false
  }
}

if (!isLocalSupabaseUrl(SUPABASE_URL)) {
  console.error(`Refusing to seed against non-local Supabase URL: ${SUPABASE_URL}`)
  process.exit(1)
}

const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const ADMIN_EMAIL = 'admin@lmsplus.local'
const INSTRUCTOR_EMAIL = 'instructor1@lmsplus.local'
const INSTRUCTOR_PASSWORD = 'instructor123!'
const MARKER = 'EVAL-1778-INVIGILATION'
const DAY_MS = 24 * 60 * 60 * 1000
const PAST_COUNT = 26

function fail(step: string, error: { message: string } | null): never {
  throw new Error(`seed-invigilation ${step}: ${error?.message ?? 'no row returned'}`)
}

async function adminUser() {
  const res = await db
    .from('users')
    .select('id, organization_id')
    .eq('email', ADMIN_EMAIL)
    .is('deleted_at', null)
    .single()
  if (res.error || !res.data) fail(`lookup ${ADMIN_EMAIL}`, res.error)
  return res.data
}

async function ensureInstructor(orgId: string): Promise<string> {
  const existing = await db
    .from('users')
    .select('id')
    .eq('email', INSTRUCTOR_EMAIL)
    .is('deleted_at', null)
    .maybeSingle()
  if (existing.error) fail('instructor lookup', existing.error)
  if (existing.data) return existing.data.id

  const auth = await db.auth.admin.createUser({
    email: INSTRUCTOR_EMAIL,
    password: INSTRUCTOR_PASSWORD,
    email_confirm: true,
  })
  if (auth.error || !auth.data.user) fail('instructor auth', auth.error)
  const id = auth.data.user.id
  const row = await db.from('users').insert({
    id,
    organization_id: orgId,
    email: INSTRUCTOR_EMAIL,
    full_name: 'Instructor One',
    role: 'instructor',
  })
  if (row.error) fail('instructor row', row.error)
  return id
}

/** Soft-cancels prior seeded sittings; `closed_at` is cleared because a sitting cannot be both closed and cancelled. */
async function clearPreviousRuns(adminId: string) {
  const res = await db
    .from('exam_sittings')
    .update({
      closed_at: null,
      closed_by: null,
      deleted_at: new Date().toISOString(),
      deleted_by: adminId,
    })
    .like('permitted_materials', `${MARKER}%`)
    .is('deleted_at', null)
  if (res.error) fail('prior sittings soft delete', res.error)
}

type Shape = {
  label: string
  invigilatorId: string
  scheduledAt: Date
  state: 'open' | 'scheduled' | 'closed'
}

async function insertSitting(orgId: string, adminId: string, s: Shape) {
  const startedAt = s.state === 'scheduled' ? null : s.scheduledAt.toISOString()
  const closedAt = s.state === 'closed' ? new Date(s.scheduledAt.getTime() + 3_600_000) : null
  const res = await db.from('exam_sittings').insert({
    organization_id: orgId,
    mode: 'in_person',
    invigilator_id: s.invigilatorId,
    created_by: adminId,
    scheduled_at: s.scheduledAt.toISOString(),
    permitted_materials: `${MARKER} ${s.label}`,
    ...(startedAt ? { started_at: startedAt, started_by: s.invigilatorId } : {}),
    ...(closedAt ? { closed_at: closedAt.toISOString(), closed_by: s.invigilatorId } : {}),
  })
  if (res.error) fail(`sitting ${s.label}`, res.error)
}

async function main() {
  const admin = await adminUser()
  const instructorId = await ensureInstructor(admin.organization_id)
  await clearPreviousRuns(admin.id)

  const now = new Date()
  const shapes: Shape[] = [
    { label: 'S-A', invigilatorId: instructorId, scheduledAt: now, state: 'open' },
    { label: 'S-B', invigilatorId: admin.id, scheduledAt: now, state: 'open' },
    {
      label: 'S-C',
      invigilatorId: instructorId,
      scheduledAt: new Date(now.getTime() + DAY_MS),
      state: 'scheduled',
    },
    {
      label: 'closed-yesterday',
      invigilatorId: instructorId,
      scheduledAt: new Date(now.getTime() - DAY_MS),
      state: 'closed',
    },
    ...Array.from(
      { length: PAST_COUNT },
      (_, i): Shape => ({
        label: `past-${i + 1}`,
        invigilatorId: instructorId,
        scheduledAt: new Date(now.getTime() - (i + 2) * DAY_MS),
        state: 'closed',
      }),
    ),
  ]
  for (const s of shapes) await insertSitting(admin.organization_id, admin.id, s)

  console.log(`
=== #1778 INVIGILATION SEEDED (${shapes.length} sittings) ===

instructor  ${INSTRUCTOR_EMAIL} / ${INSTRUCTOR_PASSWORD}
admin       ${ADMIN_EMAIL}
List        http://localhost:3000/app/invigilation
`)
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
