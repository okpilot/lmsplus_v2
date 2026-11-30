/**
 * Red Team Spec: attempt notes + sitting incidents writer scope (Vectors OT, OU, OV, #1778)
 *
 * OT: same-org instructor B (not the invigilator) and a cross-org admin call add_attempt_note,
 * add_sitting_incident, edit_attempt_note and delete_attempt_note against instructor C's open
 * sitting. Expected: `sitting_not_found` for every call; no note/incident row, no audit row names
 * them; C's note is unchanged. CONTROL: C adds a note and an incident.
 *
 * OU: C authors a note; the admin reassigns the sitting to D. Expected: C edit/delete
 * `sitting_not_found`; D edit/delete of C's note `not_author`; the note is unchanged. CONTROL: D
 * adds and edits D's own note; the admin edits C's note.
 *
 * OV: the attempt's own student calls the four writers (`not_staff`) and, like invigilator C,
 * SELECTs / INSERTs / UPDATEs exam_attempt_notes and exam_sitting_incidents directly (denied).
 * CONTROL: the RPC-written rows exist (service role read).
 *
 * Hermetic: sittings carry EXAM_SITTING_E2E_PREFIX; note/incident text carries MARKER. afterEach
 * soft-deletes notes, incidents, session, then cleanupSittingFixtures (per-step accumulator).
 */

import { expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { insertPassedSession } from '../../lib/integration-support/passed-session'
import { randomCode } from '../helpers/code-gen'
import { getAdminClient } from '../helpers/supabase'
import {
  cleanupSittingFixtures,
  createSittingRpc,
  insertEntry,
  insertMarkedSubject,
  type SittingTrack,
} from './helpers/exam-sitting-seed'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { upsertUser } from './helpers/seed-core'
import { E2E_REDTEAM_NOTE_MARKER } from './helpers/seed-markers'
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  seedCrossOrgAdmin,
  seedRedTeamAdmin,
} from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>

const MARKER = E2E_REDTEAM_NOTE_MARKER
const USER = 'redteam-note'
const INS_B = { email: `${USER}-b@lmsplus.local`, password: `${USER}-b-2026!` }
const INS_C = { email: `${USER}-c@lmsplus.local`, password: `${USER}-c-2026!` }
const INS_D = { email: `${USER}-d@lmsplus.local`, password: `${USER}-d-2026!` }
const STU = { email: `${USER}-student@lmsplus.local`, password: `${USER}-student-2026!` }

type Fixture = { sid: string; sessionId: string }

async function call(client: SupabaseClient, fn: string, args: Record<string, unknown>) {
  const { error } = await client.rpc(fn, args)
  return error?.message ?? null
}

async function notesOf(admin: Admin, sessionId: string) {
  const { data, error } = await admin
    .from('exam_attempt_notes')
    .select('id, author_id, note, edited_by, deleted_at')
    .eq('session_id', sessionId)
    .order('created_at')
  if (error) throw new Error(`notes ${sessionId}: ${error.message}`)
  return data ?? []
}

async function incidentsOf(admin: Admin, sittingId: string) {
  const { data, error } = await admin
    .from('exam_sitting_incidents')
    .select('id, author_id, incident_text')
    .eq('sitting_id', sittingId)
  if (error) throw new Error(`incidents ${sittingId}: ${error.message}`)
  return data ?? []
}

async function auditActors(admin: Admin, resourceId: string) {
  const { data, error } = await admin
    .from('audit_events')
    .select('actor_id, event_type')
    .eq('resource_id', resourceId)
    .in('event_type', [
      'exam_attempt.note_added',
      'exam_attempt.note_edited',
      'exam_attempt.note_deleted',
      'exam_sitting.incident_added',
    ])
  if (error) throw new Error(`audit ${resourceId}: ${error.message}`)
  return (data ?? []).map((r) => `${r.event_type}:${r.actor_id}`)
}

test.describe('Red Team: attempt notes + incidents writer scope (OT, OU, OV)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmontAdmin: SupabaseClient
  let cross: SupabaseClient
  let crossId: string
  let student: SupabaseClient
  let studentId: string
  let orgId: string
  let egmontAdminId: string
  let insB: SupabaseClient
  let insC: SupabaseClient
  let insD: SupabaseClient
  let insBId: string
  let insCId: string
  let insDId: string
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  async function openAttempt(invigilatorId: string): Promise<Fixture> {
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const cfg = await admin.from('exam_configs').insert({
      organization_id: orgId,
      subject_id: subjectId,
      enabled: true,
      total_questions: 10,
      time_limit_seconds: 3600,
      pass_mark: 75,
    })
    if (cfg.error) throw new Error(`exam_configs: ${cfg.error.message}`)
    const sid = await createSittingRpc(egmontAdmin, invigilatorId)
    track.sittingIds.push(sid)
    const eid = await insertEntry(admin, { orgId, sittingId: sid, userId: studentId, subjectId })
    expect(await call(egmontAdmin, 'start_exam_sitting', { p_sitting_id: sid }), 'start').toBeNull()
    const sessionId = await insertPassedSession(admin, {
      orgId,
      userId: studentId,
      subjectId,
      score: 90,
      endedAt: new Date(Date.now() - 60_000),
    })
    sessionIds.push(sessionId)
    const code = await admin.from('internal_exam_codes').insert({
      code: randomCode(),
      organization_id: orgId,
      issued_by: egmontAdminId,
      sitting_entry_id: eid,
      student_id: studentId,
      subject_id: subjectId,
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      consumed_at: new Date().toISOString(),
      consumed_session_id: sessionId,
    })
    if (code.error) throw new Error(`code: ${code.error.message}`)
    return { sid, sessionId }
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    const c = await seedCrossOrgAdmin()
    orgId = a.orgId
    egmontAdminId = a.adminUserId
    track.adminId = a.adminUserId
    crossId = c.adminUserId
    studentId = await upsertUser(admin, STU.email, STU.password, orgId)
    insBId = await upsertUser(admin, INS_B.email, INS_B.password, orgId, 'instructor')
    insCId = await upsertUser(admin, INS_C.email, INS_C.password, orgId, 'instructor')
    insDId = await upsertUser(admin, INS_D.email, INS_D.password, orgId, 'instructor')
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    cross = await createAuthenticatedClient(c.email, c.password)
    student = await createAuthenticatedClient(STU.email, STU.password)
    insB = await createAuthenticatedClient(INS_B.email, INS_B.password)
    insC = await createAuthenticatedClient(INS_C.email, INS_C.password)
    insD = await createAuthenticatedClient(INS_D.email, INS_D.password)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    const now = new Date().toISOString()
    const sess = sessionIds.splice(0)
    const sits = [...track.sittingIds]
    const steps: [
      string,
      () => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
    ][] = [
      [
        'notes',
        () =>
          admin
            .from('exam_attempt_notes')
            .update({ deleted_at: now, deleted_by: egmontAdminId })
            .in('session_id', sess)
            .is('deleted_at', null)
            .select('id'),
      ],
      [
        'incidents',
        () =>
          admin
            .from('exam_sitting_incidents')
            .update({ deleted_at: now, deleted_by: egmontAdminId })
            .in('sitting_id', sits)
            .is('deleted_at', null)
            .select('id'),
      ],
      [
        'sessions',
        () =>
          admin
            .from('quiz_sessions')
            .update({ deleted_at: now })
            .in('id', sess)
            .is('deleted_at', null)
            .select('id'),
      ],
    ]
    for (const [label, run] of steps) {
      try {
        const { data, error } = await run()
        if (error) errors.push(`${label}: ${error.message}`)
        else if (data && data.length > 0)
          console.log(`cleanup ${label}: soft-deleted ${data.length} row(s)`)
      } catch (e) {
        errors.push(`${label}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    try {
      await cleanupSittingFixtures(admin, track)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`cleanup: ${errors.join('; ')}`)
  })

  test('OT: a non-invigilator instructor and a cross-org admin get sitting_not_found', async () => {
    const { sid, sessionId } = await openAttempt(insCId)
    // CONTROL: the invigilator writes a note and an incident.
    expect(
      await call(insC, 'add_attempt_note', { p_session_id: sessionId, p_text: `${MARKER} c` }),
    ).toBeNull()
    expect(
      await call(insC, 'add_sitting_incident', {
        p_sitting_id: sid,
        p_category: 'other',
        p_text: `${MARKER} c`,
      }),
    ).toBeNull()
    const before = await notesOf(admin, sessionId)
    expect(before).toHaveLength(1)
    expect(before[0]).toMatchObject({ author_id: insCId, note: `${MARKER} c`, deleted_at: null })
    const noteId = before[0]?.id as string
    expect(await incidentsOf(admin, sid)).toHaveLength(1)

    for (const [label, client] of [
      ['B', insB],
      ['cross', cross],
    ] as const) {
      expect(
        await call(client, 'add_attempt_note', { p_session_id: sessionId, p_text: `${MARKER} x` }),
        `${label} add note`,
      ).toMatch(/sitting_not_found/)
      expect(
        await call(client, 'add_sitting_incident', {
          p_sitting_id: sid,
          p_category: 'other',
          p_text: `${MARKER} x`,
        }),
        `${label} add incident`,
      ).toMatch(/sitting_not_found/)
      expect(
        await call(client, 'edit_attempt_note', { p_note_id: noteId, p_text: `${MARKER} x` }),
        `${label} edit`,
      ).toMatch(/sitting_not_found/)
      expect(
        await call(client, 'delete_attempt_note', { p_note_id: noteId }),
        `${label} delete`,
      ).toMatch(/sitting_not_found/)
    }

    expect(await notesOf(admin, sessionId)).toEqual(before)
    expect(await incidentsOf(admin, sid)).toEqual([
      expect.objectContaining({ author_id: insCId, incident_text: `${MARKER} c` }),
    ])
    const actors = [...(await auditActors(admin, sessionId)), ...(await auditActors(admin, sid))]
    expect(actors.sort()).toEqual(
      [`exam_attempt.note_added:${insCId}`, `exam_sitting.incident_added:${insCId}`].sort(),
    )
    for (const id of [insBId, crossId]) expect(actors.join(' ')).not.toContain(id)
  })

  test('OU: a reassigned-away author and the new invigilator cannot edit or delete the note', async () => {
    const { sid, sessionId } = await openAttempt(insCId)
    expect(
      await call(insC, 'add_attempt_note', { p_session_id: sessionId, p_text: `${MARKER} c` }),
    ).toBeNull()
    const [cNote] = await notesOf(admin, sessionId)
    const cNoteId = cNote?.id as string
    expect(
      await call(egmontAdmin, 'update_exam_sitting', {
        p_sitting_id: sid,
        p_invigilator_id: insDId,
      }),
      'reassign',
    ).toBeNull()

    expect(
      await call(insC, 'edit_attempt_note', { p_note_id: cNoteId, p_text: `${MARKER} c2` }),
      'C edit',
    ).toMatch(/sitting_not_found/)
    expect(await call(insC, 'delete_attempt_note', { p_note_id: cNoteId }), 'C delete').toMatch(
      /sitting_not_found/,
    )
    expect(
      await call(insD, 'edit_attempt_note', { p_note_id: cNoteId, p_text: `${MARKER} d` }),
      'D edit',
    ).toMatch(/not_author/)
    expect(await call(insD, 'delete_attempt_note', { p_note_id: cNoteId }), 'D delete').toMatch(
      /not_author/,
    )
    expect(await notesOf(admin, sessionId)).toEqual([cNote])

    // CONTROL: D writes and edits D's own note; the admin edits C's note.
    expect(
      await call(insD, 'add_attempt_note', { p_session_id: sessionId, p_text: `${MARKER} d` }),
    ).toBeNull()
    const dNote = (await notesOf(admin, sessionId)).find((n) => n.author_id === insDId)
    expect(dNote).toBeDefined()
    expect(
      await call(insD, 'edit_attempt_note', { p_note_id: dNote?.id, p_text: `${MARKER} d2` }),
    ).toBeNull()
    expect(
      await call(egmontAdmin, 'edit_attempt_note', {
        p_note_id: cNoteId,
        p_text: `${MARKER} admin`,
      }),
    ).toBeNull()
    const after = await notesOf(admin, sessionId)
    expect(after.find((n) => n.id === cNoteId)).toMatchObject({
      note: `${MARKER} admin`,
      edited_by: egmontAdminId,
      author_id: insCId,
    })
    expect(after.find((n) => n.id === dNote?.id)).toMatchObject({
      note: `${MARKER} d2`,
      edited_by: insDId,
    })
  })

  test('OV: the student gets not_staff; direct table access is denied to student and staff', async () => {
    const { sid, sessionId } = await openAttempt(insCId)
    expect(
      await call(insC, 'add_attempt_note', { p_session_id: sessionId, p_text: `${MARKER} c` }),
    ).toBeNull()
    expect(
      await call(insC, 'add_sitting_incident', {
        p_sitting_id: sid,
        p_category: 'technical',
        p_text: `${MARKER} c`,
      }),
    ).toBeNull()
    const [note] = await notesOf(admin, sessionId)
    const [incident] = await incidentsOf(admin, sid)
    expect(note).toBeDefined()
    expect(incident).toBeDefined()
    const noteId = note?.id as string

    expect(
      await call(student, 'add_attempt_note', { p_session_id: sessionId, p_text: `${MARKER} s` }),
    ).toMatch(/not_staff/)
    expect(
      await call(student, 'add_sitting_incident', {
        p_sitting_id: sid,
        p_category: 'other',
        p_text: `${MARKER} s`,
      }),
    ).toMatch(/not_staff/)
    expect(
      await call(student, 'edit_attempt_note', { p_note_id: noteId, p_text: `${MARKER} s` }),
    ).toMatch(/not_staff/)
    expect(await call(student, 'delete_attempt_note', { p_note_id: noteId })).toMatch(/not_staff/)

    for (const [label, client] of [
      ['student', student],
      ['invigilator', insC],
    ] as const) {
      const sel = await client.from('exam_attempt_notes').select('id').eq('session_id', sessionId)
      expect(sel.error?.message ?? '', `${label} SELECT notes`).toMatch(/permission denied/i)
      const selI = await client.from('exam_sitting_incidents').select('id').eq('sitting_id', sid)
      expect(selI.error?.message ?? '', `${label} SELECT incidents`).toMatch(/permission denied/i)
      const upd = await client
        .from('exam_attempt_notes')
        .update({ note: `${MARKER} forged` })
        .eq('id', noteId)
      expect(upd.error?.message ?? '', `${label} UPDATE note`).toMatch(/permission denied/i)
      const updI = await client
        .from('exam_sitting_incidents')
        .update({ incident_text: `${MARKER} forged` })
        .eq('id', incident?.id as string)
      expect(updI.error?.message ?? '', `${label} UPDATE incident`).toMatch(/permission denied/i)
      const ins = await client.from('exam_attempt_notes').insert({
        organization_id: orgId,
        session_id: sessionId,
        student_id: studentId,
        author_id: insBId,
        note: `${MARKER} forged`,
      })
      expect(ins.error?.message ?? '', `${label} INSERT note`).toMatch(/permission denied/i)
      const insI = await client.from('exam_sitting_incidents').insert({
        organization_id: orgId,
        sitting_id: sid,
        category: 'other',
        incident_text: `${MARKER} forged`,
        author_id: insBId,
      })
      expect(insI.error?.message ?? '', `${label} INSERT incident`).toMatch(/permission denied/i)
    }

    expect(await notesOf(admin, sessionId)).toEqual([note])
    expect(await incidentsOf(admin, sid)).toEqual([incident])
    expect((await auditActors(admin, sessionId)).join(' ')).not.toContain(studentId)
  })
})
