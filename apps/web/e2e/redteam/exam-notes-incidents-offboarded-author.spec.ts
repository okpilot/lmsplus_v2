/**
 * Red Team Spec: offboarded author + foreign-session notes (Vectors PB, PC, #1778)
 *
 * PB: invigilator E writes a note and an incident, then is deactivated (users.deleted_at) and,
 * separately, demoted to student. E calls every note/incident
 * writer and reader. Expected: `not_authenticated` for every call of the
 * deactivated E, `not_staff` for every call of the demoted E; rows unchanged; no audit row after the
 * control. CONTROL: active E adds/edits; after restore E edits again.
 *
 * PC: E invigilates the student's internal-exam attempt and targets the same student's quick_quiz
 * session (no code). Expected: add_attempt_note / list_attempt_notes `sitting_not_found`; no note
 * row. CONTROL: the internal-exam session accepts and lists E's note.
 *
 * Hermetic: sittings carry EXAM_SITTING_E2E_PREFIX; note/incident text carries MARKER. afterEach
 * restores E (deleted_at null, role instructor), soft-deletes notes, incidents, sessions, then
 * cleanupSittingFixtures.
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
import { ADMIN_EMAIL, ADMIN_PASSWORD, seedRedTeamAdmin } from './helpers/seed-users'

type Admin = ReturnType<typeof getAdminClient>

const MARKER = E2E_REDTEAM_NOTE_MARKER
const USER = 'redteam-noteoff'
const INS_E = { email: `${USER}-e@lmsplus.local`, password: `${USER}-e-2026!` }
const STU = { email: `${USER}-student@lmsplus.local`, password: `${USER}-student-2026!` }

const AUDIT_TYPES = [
  'exam_attempt.note_added',
  'exam_attempt.note_edited',
  'exam_attempt.note_deleted',
  'exam_sitting.incident_added',
  'exam_sitting.incident_edited',
  'exam_sitting.incident_deleted',
]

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
    .select('id, author_id, category, incident_text, edited_by, deleted_at')
    .eq('sitting_id', sittingId)
  if (error) throw new Error(`incidents ${sittingId}: ${error.message}`)
  return data ?? []
}

async function auditCount(admin: Admin, actorId: string, resourceIds: string[]) {
  const { count, error } = await admin
    .from('audit_events')
    .select('id', { count: 'exact', head: true })
    .eq('actor_id', actorId)
    .in('resource_id', resourceIds)
    .in('event_type', AUDIT_TYPES)
  if (error) throw new Error(`audit ${actorId}: ${error.message}`)
  return count ?? 0
}

async function setUser(admin: Admin, id: string, patch: Record<string, unknown>) {
  const { error } = await admin.from('users').update(patch).eq('id', id)
  if (error) throw new Error(`users ${id}: ${error.message}`)
}

test.describe('Red Team: offboarded author and foreign-session notes (PB, PC)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmontAdmin: SupabaseClient
  let insE: SupabaseClient
  let insEId: string
  let studentId: string
  let orgId: string
  let egmontAdminId: string
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const sessionIds: string[] = []

  async function openAttempt(): Promise<{ sid: string; sessionId: string; subjectId: string }> {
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
    const sid = await createSittingRpc(egmontAdmin, insEId)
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
    return { sid, sessionId, subjectId }
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    orgId = a.orgId
    egmontAdminId = a.adminUserId
    track.adminId = a.adminUserId
    studentId = await upsertUser(admin, STU.email, STU.password, orgId)
    insEId = await upsertUser(admin, INS_E.email, INS_E.password, orgId, 'instructor')
    await setUser(admin, insEId, { deleted_at: null, role: 'instructor' })
    egmontAdmin = await createAuthenticatedClient(ADMIN_EMAIL, ADMIN_PASSWORD)
    insE = await createAuthenticatedClient(INS_E.email, INS_E.password)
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
        'restore E',
        () =>
          admin
            .from('users')
            .update({ deleted_at: null, role: 'instructor' })
            .eq('id', insEId)
            .select('id'),
      ],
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
        else if (data && data.length > 0) console.log(`cleanup ${label}: ${data.length} row(s)`)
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

  test('PB: a deactivated or demoted author keeps no note/incident access on a live JWT', async () => {
    const { sid, sessionId } = await openAttempt()
    // CONTROL: active E writes and edits.
    expect(
      await call(insE, 'add_attempt_note', { p_session_id: sessionId, p_text: `${MARKER} e` }),
    ).toBeNull()
    expect(
      await call(insE, 'add_sitting_incident', {
        p_sitting_id: sid,
        p_category: 'other',
        p_text: `${MARKER} e`,
      }),
    ).toBeNull()
    const [note] = await notesOf(admin, sessionId)
    const [incident] = await incidentsOf(admin, sid)
    expect(note).toMatchObject({ author_id: insEId, note: `${MARKER} e`, deleted_at: null })
    expect(incident).toMatchObject({ author_id: insEId, incident_text: `${MARKER} e` })
    const noteId = note?.id as string
    const incidentId = incident?.id as string
    expect(
      await call(insE, 'edit_attempt_note', { p_note_id: noteId, p_text: `${MARKER} e1` }),
    ).toBeNull()
    const notesBefore = await notesOf(admin, sessionId)
    const incidentsBefore = await incidentsOf(admin, sid)
    const auditBefore = await auditCount(admin, insEId, [sessionId, sid])
    expect(auditBefore).toBe(3)

    for (const [label, patch, token] of [
      ['deactivated', { deleted_at: new Date().toISOString() }, /^not_authenticated$/],
      ['demoted', { deleted_at: null, role: 'student' }, /not_staff/],
    ] as const) {
      await setUser(admin, insEId, patch)
      // The restore ended the sign-in too, so E signs in again.
      if (patch.deleted_at === null)
        insE = await createAuthenticatedClient(INS_E.email, INS_E.password)
      const probes: [string, Record<string, unknown>][] = [
        ['add_attempt_note', { p_session_id: sessionId, p_text: `${MARKER} x` }],
        ['add_sitting_incident', { p_sitting_id: sid, p_category: 'other', p_text: `${MARKER} x` }],
        ['edit_attempt_note', { p_note_id: noteId, p_text: `${MARKER} x` }],
        ['delete_attempt_note', { p_note_id: noteId }],
        [
          'edit_sitting_incident',
          { p_incident_id: incidentId, p_category: 'technical', p_text: `${MARKER} x` },
        ],
        ['delete_sitting_incident', { p_incident_id: incidentId }],
        ['list_attempt_notes', { p_session_id: sessionId }],
        ['list_sitting_incidents', { p_sitting_id: sid }],
        ['list_invigilation_roster', { p_sitting_id: sid, p_limit: 50, p_offset: 0 }],
      ]
      for (const [fn, args] of probes) {
        expect(await call(insE, fn, args), `${label} ${fn}`).toMatch(token)
      }
    }

    expect(await notesOf(admin, sessionId)).toEqual(notesBefore)
    expect(await incidentsOf(admin, sid)).toEqual(incidentsBefore)
    expect(await auditCount(admin, insEId, [sessionId, sid])).toBe(auditBefore)

    // CONTROL: restored E edits again.
    await setUser(admin, insEId, { deleted_at: null, role: 'instructor' })
    expect(
      await call(insE, 'edit_attempt_note', { p_note_id: noteId, p_text: `${MARKER} e2` }),
    ).toBeNull()
    expect((await notesOf(admin, sessionId))[0]).toMatchObject({ note: `${MARKER} e2` })
  })

  test("PC: the invigilator cannot note or list the student's non-exam session", async () => {
    const { sessionId, subjectId } = await openAttempt()
    const practice = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode: 'quick_quiz',
        subject_id: subjectId,
        config: { question_ids: [] },
        total_questions: 0,
        started_at: new Date(Date.now() - 600_000).toISOString(),
        ended_at: new Date(Date.now() - 60_000).toISOString(),
      })
      .select('id')
      .single()
    if (practice.error || !practice.data) throw new Error(`practice: ${practice.error?.message}`)
    const practiceId = practice.data.id as string
    sessionIds.push(practiceId)

    // CONTROL: the internal-exam session accepts and lists E's note.
    expect(
      await call(insE, 'add_attempt_note', { p_session_id: sessionId, p_text: `${MARKER} ok` }),
    ).toBeNull()
    const listed = await insE.rpc('list_attempt_notes', { p_session_id: sessionId })
    expect(listed.error).toBeNull()
    expect((listed.data ?? []).map((r: { note: string }) => r.note)).toEqual([`${MARKER} ok`])

    expect(
      await call(insE, 'add_attempt_note', { p_session_id: practiceId, p_text: `${MARKER} x` }),
      'add on practice',
    ).toMatch(/sitting_not_found/)
    expect(
      await call(egmontAdmin, 'add_attempt_note', {
        p_session_id: practiceId,
        p_text: `${MARKER} x`,
      }),
      'admin add on practice',
    ).toMatch(/sitting_not_found/)
    expect(
      await call(insE, 'list_attempt_notes', { p_session_id: practiceId }),
      'list practice',
    ).toMatch(/sitting_not_found/)
    expect(await notesOf(admin, practiceId)).toEqual([])
  })
})
