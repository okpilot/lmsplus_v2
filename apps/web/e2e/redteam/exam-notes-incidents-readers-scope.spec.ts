/**
 * Red Team Spec: notes + incidents readers, incident edit/delete, roster note_count (Vectors OW, OX, OY, #1778)
 *
 * OW: same-org instructor B (not the invigilator) and a cross-org admin call list_attempt_notes,
 * list_sitting_incidents, edit_sitting_incident, delete_sitting_incident and
 * list_invigilation_roster against instructor C's open sitting: `sitting_not_found`. The attempt's
 * student: `not_staff`. The incident is unchanged; no incident_edited/deleted audit row.
 * CONTROL: C reads the note, the incident and roster note_count = 1.
 *
 * OX: C authors an incident; the admin reassigns the sitting to D. C: `sitting_not_found` on edit,
 * delete and both readers. D on C's incident: `not_author`. CONTROL: D reads C's incident, adds,
 * edits and deletes D's own; the admin edits C's incident.
 *
 * OY: C writes two notes and two incidents, deletes one of each. Readers and roster note_count
 * omit the deleted rows; edit/delete of a deleted row: `note_not_found` / `incident_not_found`,
 * row unchanged. CONTROL: before the deletes, both readers return 2 and note_count = 2.
 *
 * Hermetic: sittings carry EXAM_SITTING_E2E_PREFIX; note/incident text carries MARKER. afterEach
 * soft-deletes notes, incidents, session, then cleanupSittingFixtures.
 */

import { expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { insertPassedSession } from '../../lib/integration-support/passed-session'
import { randomCode } from '../helpers/code-gen'
import { must } from '../helpers/narrow'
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
type Row = Record<string, unknown>

const MARKER = E2E_REDTEAM_NOTE_MARKER
const USER = 'redteam-noteread'
const INS_B = { email: `${USER}-b@lmsplus.local`, password: `${USER}-b-2026!` }
const INS_C = { email: `${USER}-c@lmsplus.local`, password: `${USER}-c-2026!` }
const INS_D = { email: `${USER}-d@lmsplus.local`, password: `${USER}-d-2026!` }
const STU = { email: `${USER}-student@lmsplus.local`, password: `${USER}-student-2026!` }
const C_NAME = `Red Team ${USER}-c`
const ROSTER = { p_limit: 50, p_offset: 0 }

type Fixture = { sid: string; sessionId: string }

async function call(client: SupabaseClient, fn: string, args: Record<string, unknown>) {
  const { error } = await client.rpc(fn, args)
  return error?.message ?? null
}

async function rows(client: SupabaseClient, fn: string, args: Record<string, unknown>) {
  const { data, error } = await client.rpc(fn, args)
  if (error) throw new Error(`${fn}: ${error.message}`)
  expect(Array.isArray(data), `${fn} returns an array`).toBe(true)
  return data as Row[]
}

async function incidentsOf(admin: Admin, sittingId: string) {
  const { data, error } = await admin
    .from('exam_sitting_incidents')
    .select(
      'id, author_id, category, incident_text, created_at, edited_at, edited_by, deleted_at, deleted_by',
    )
    .eq('sitting_id', sittingId)
    .order('created_at')
  if (error) throw new Error(`incidents ${sittingId}: ${error.message}`)
  return data ?? []
}

async function notesOf(admin: Admin, sessionId: string) {
  const { data, error } = await admin
    .from('exam_attempt_notes')
    .select('id, author_id, note, created_at, edited_at, edited_by, deleted_at, deleted_by')
    .eq('session_id', sessionId)
    .order('created_at')
  if (error) throw new Error(`notes ${sessionId}: ${error.message}`)
  return data ?? []
}

function noteReaderRow(n: Row, authorName: string, totalCount: number): Row {
  return {
    id: n.id,
    note: n.note,
    author_id: n.author_id,
    author_name: authorName,
    created_at: n.created_at,
    edited_at: null,
    edited_by_name: null,
    total_count: totalCount,
  }
}

function incidentReaderRow(i: Row, authorName: string, totalCount: number): Row {
  return {
    id: i.id,
    category: i.category,
    incident_text: i.incident_text,
    author_id: i.author_id,
    author_name: authorName,
    created_at: i.created_at,
    edited_at: null,
    edited_by_name: null,
    total_count: totalCount,
  }
}

async function incidentAudit(admin: Admin, sittingId: string) {
  const { data, error } = await admin
    .from('audit_events')
    .select('actor_id, event_type')
    .eq('resource_id', sittingId)
    .in('event_type', ['exam_sitting.incident_edited', 'exam_sitting.incident_deleted'])
  if (error) throw new Error(`audit ${sittingId}: ${error.message}`)
  return (data ?? []).map((r) => `${r.event_type}:${r.actor_id}`).sort()
}

test.describe('Red Team: notes + incidents readers and incident edit/delete scope (OW, OX, OY)', () => {
  test.setTimeout(180_000)

  let admin: Admin
  let egmontAdmin: SupabaseClient
  let cross: SupabaseClient
  let student: SupabaseClient
  let studentId: string
  let orgId: string
  let egmontAdminId: string
  let insB: SupabaseClient
  let insC: SupabaseClient
  let insD: SupabaseClient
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

  async function noteCount(client: SupabaseClient, sid: string, sessionId: string) {
    const roster = await rows(client, 'list_invigilation_roster', { p_sitting_id: sid, ...ROSTER })
    const mine = roster.filter((r) => r.session_id === sessionId)
    expect(mine, 'roster row for the attempt').toHaveLength(1)
    return mine[0]?.note_count
  }

  test.beforeAll(async () => {
    admin = getAdminClient()
    const a = await seedRedTeamAdmin()
    const c = await seedCrossOrgAdmin()
    orgId = a.orgId
    egmontAdminId = a.adminUserId
    track.adminId = a.adminUserId
    studentId = await upsertUser(admin, STU.email, STU.password, orgId)
    await upsertUser(admin, INS_B.email, INS_B.password, orgId, 'instructor')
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

  test('OW: non-invigilator, cross-org admin and student cannot read notes or edit incidents', async () => {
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
    const before = await incidentsOf(admin, sid)
    expect(before).toHaveLength(1)
    const incidentId = before[0]?.id as string
    const storedNotes = await notesOf(admin, sessionId)
    expect(storedNotes).toHaveLength(1)

    // CONTROL: the invigilator reads the note, the incident and the roster count.
    const notes = await rows(insC, 'list_attempt_notes', { p_session_id: sessionId })
    expect(notes).toEqual([noteReaderRow(must(storedNotes[0], 'stored note'), C_NAME, 1)])
    const incidents = await rows(insC, 'list_sitting_incidents', { p_sitting_id: sid })
    expect(incidents).toEqual([incidentReaderRow(must(before[0], 'stored incident'), C_NAME, 1)])
    expect(await noteCount(insC, sid, sessionId)).toBe(1)

    for (const [label, client, token] of [
      ['B', insB, /sitting_not_found/],
      ['cross', cross, /sitting_not_found/],
      ['student', student, /not_staff/],
    ] as const) {
      expect(
        await call(client, 'list_attempt_notes', { p_session_id: sessionId }),
        `${label} list notes`,
      ).toMatch(token)
      expect(
        await call(client, 'list_sitting_incidents', { p_sitting_id: sid }),
        `${label} list incidents`,
      ).toMatch(token)
      expect(
        await call(client, 'list_invigilation_roster', { p_sitting_id: sid, ...ROSTER }),
        `${label} roster`,
      ).toMatch(token)
      expect(
        await call(client, 'edit_sitting_incident', {
          p_incident_id: incidentId,
          p_category: 'suspected_misconduct',
          p_text: `${MARKER} x`,
        }),
        `${label} edit incident`,
      ).toMatch(token)
      expect(
        await call(client, 'delete_sitting_incident', { p_incident_id: incidentId }),
        `${label} delete incident`,
      ).toMatch(token)
    }

    expect(await incidentsOf(admin, sid)).toEqual(before)
    expect(await incidentAudit(admin, sid)).toEqual([])
  })

  test('OX: a reassigned-away author and a non-author invigilator cannot edit or delete the incident', async () => {
    const { sid, sessionId } = await openAttempt(insCId)
    expect(
      await call(insC, 'add_attempt_note', { p_session_id: sessionId, p_text: `${MARKER} c` }),
    ).toBeNull()
    expect(
      await call(insC, 'add_sitting_incident', {
        p_sitting_id: sid,
        p_category: 'disturbance',
        p_text: `${MARKER} c`,
      }),
    ).toBeNull()
    const [cInc] = await incidentsOf(admin, sid)
    const cIncId = cInc?.id as string
    expect(cInc).toMatchObject({ author_id: insCId, deleted_at: null })
    expect(
      await call(egmontAdmin, 'update_exam_sitting', {
        p_sitting_id: sid,
        p_invigilator_id: insDId,
      }),
      'reassign',
    ).toBeNull()

    expect(
      await call(insC, 'edit_sitting_incident', {
        p_incident_id: cIncId,
        p_category: 'other',
        p_text: `${MARKER} c2`,
      }),
      'C edit',
    ).toMatch(/sitting_not_found/)
    expect(
      await call(insC, 'delete_sitting_incident', { p_incident_id: cIncId }),
      'C delete',
    ).toMatch(/sitting_not_found/)
    expect(
      await call(insC, 'list_sitting_incidents', { p_sitting_id: sid }),
      'C list incidents',
    ).toMatch(/sitting_not_found/)
    expect(
      await call(insC, 'list_attempt_notes', { p_session_id: sessionId }),
      'C list notes',
    ).toMatch(/sitting_not_found/)
    expect(
      await call(insD, 'edit_sitting_incident', {
        p_incident_id: cIncId,
        p_category: 'other',
        p_text: `${MARKER} d`,
      }),
      'D edit',
    ).toMatch(/not_author/)
    expect(
      await call(insD, 'delete_sitting_incident', { p_incident_id: cIncId }),
      'D delete',
    ).toMatch(/not_author/)
    expect(await incidentsOf(admin, sid)).toEqual([cInc])
    expect(await incidentAudit(admin, sid)).toEqual([])

    // CONTROL: D reads C's incident and note; D edits and deletes D's own; the admin edits C's.
    const [cNote] = await notesOf(admin, sessionId)
    expect(cNote).toBeDefined()
    expect(await rows(insD, 'list_sitting_incidents', { p_sitting_id: sid })).toEqual([
      incidentReaderRow(must(cInc, 'C incident'), C_NAME, 1),
    ])
    expect(await rows(insD, 'list_attempt_notes', { p_session_id: sessionId })).toEqual([
      noteReaderRow(must(cNote, 'C note'), C_NAME, 1),
    ])
    expect(
      await call(insD, 'add_sitting_incident', {
        p_sitting_id: sid,
        p_category: 'other',
        p_text: `${MARKER} d`,
      }),
    ).toBeNull()
    const dInc = (await incidentsOf(admin, sid)).find((i) => i.author_id === insDId)
    expect(dInc).toBeDefined()
    const dIncId = dInc?.id as string
    expect(
      await call(insD, 'edit_sitting_incident', {
        p_incident_id: dIncId,
        p_category: 'technical',
        p_text: `${MARKER} d2`,
      }),
    ).toBeNull()
    expect(await call(insD, 'delete_sitting_incident', { p_incident_id: dIncId })).toBeNull()
    expect(
      await call(egmontAdmin, 'edit_sitting_incident', {
        p_incident_id: cIncId,
        p_category: 'suspected_misconduct',
        p_text: `${MARKER} admin`,
      }),
    ).toBeNull()
    const after = await incidentsOf(admin, sid)
    expect(after.find((i) => i.id === cIncId)).toMatchObject({
      author_id: insCId,
      category: 'suspected_misconduct',
      incident_text: `${MARKER} admin`,
      edited_by: egmontAdminId,
      deleted_at: null,
    })
    expect(after.find((i) => i.id === dIncId)).toMatchObject({
      category: 'technical',
      incident_text: `${MARKER} d2`,
      edited_by: insDId,
      deleted_by: insDId,
    })
    expect(await incidentAudit(admin, sid)).toEqual(
      [
        `exam_sitting.incident_edited:${insDId}`,
        `exam_sitting.incident_deleted:${insDId}`,
        `exam_sitting.incident_edited:${egmontAdminId}`,
      ].sort(),
    )
  })

  test('OY: soft-deleted notes and incidents leave the readers and note_count and stay deleted', async () => {
    const { sid, sessionId } = await openAttempt(insCId)
    for (const n of ['1', '2']) {
      expect(
        await call(insC, 'add_attempt_note', {
          p_session_id: sessionId,
          p_text: `${MARKER} n${n}`,
        }),
      ).toBeNull()
      expect(
        await call(insC, 'add_sitting_incident', {
          p_sitting_id: sid,
          p_category: 'other',
          p_text: `${MARKER} i${n}`,
        }),
      ).toBeNull()
    }
    const notes = await notesOf(admin, sessionId)
    const incidents = await incidentsOf(admin, sid)
    expect(notes).toHaveLength(2)
    expect(incidents).toHaveLength(2)

    // CONTROL: both rows visible before the deletes.
    const liveNotes = await rows(insC, 'list_attempt_notes', { p_session_id: sessionId })
    expect(liveNotes).toEqual(notes.map((n) => noteReaderRow(n, C_NAME, 2)))
    expect(liveNotes.map((r) => r.note)).toEqual([`${MARKER} n1`, `${MARKER} n2`])
    const liveInc = await rows(insC, 'list_sitting_incidents', { p_sitting_id: sid })
    expect(liveInc).toEqual([...incidents].reverse().map((i) => incidentReaderRow(i, C_NAME, 2)))
    expect(liveInc.map((r) => r.incident_text).sort()).toEqual([`${MARKER} i1`, `${MARKER} i2`])
    expect(await noteCount(insC, sid, sessionId)).toBe(2)

    const delNote = notes[0]?.id as string
    const delInc = incidents[0]?.id as string
    expect(await call(insC, 'delete_attempt_note', { p_note_id: delNote })).toBeNull()
    expect(await call(insC, 'delete_sitting_incident', { p_incident_id: delInc })).toBeNull()
    const notesDeleted = await notesOf(admin, sessionId)
    const incDeleted = await incidentsOf(admin, sid)
    expect(notesDeleted.find((n) => n.id === delNote)).toMatchObject({ deleted_by: insCId })
    expect(incDeleted.find((i) => i.id === delInc)).toMatchObject({ deleted_by: insCId })

    expect(await rows(insC, 'list_attempt_notes', { p_session_id: sessionId })).toEqual([
      noteReaderRow(must(notes[1], 'second note'), C_NAME, 1),
    ])
    expect(await rows(insC, 'list_sitting_incidents', { p_sitting_id: sid })).toEqual([
      incidentReaderRow(must(incidents[1], 'second incident'), C_NAME, 1),
    ])
    expect(await noteCount(insC, sid, sessionId)).toBe(1)

    for (const client of [insC, egmontAdmin]) {
      expect(
        await call(client, 'edit_attempt_note', { p_note_id: delNote, p_text: `${MARKER} revive` }),
      ).toMatch(/note_not_found/)
      expect(await call(client, 'delete_attempt_note', { p_note_id: delNote })).toMatch(
        /note_not_found/,
      )
      expect(
        await call(client, 'edit_sitting_incident', {
          p_incident_id: delInc,
          p_category: 'other',
          p_text: `${MARKER} revive`,
        }),
      ).toMatch(/incident_not_found/)
      expect(await call(client, 'delete_sitting_incident', { p_incident_id: delInc })).toMatch(
        /incident_not_found/,
      )
    }
    expect(await notesOf(admin, sessionId)).toEqual(notesDeleted)
    expect(await incidentsOf(admin, sid)).toEqual(incDeleted)
  })
})
