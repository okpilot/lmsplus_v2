import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  cleanupReferenceData,
  cleanupTestData,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  type ReferenceIds,
  seedReferenceData,
  signInAs,
} from '@/lib/integration-support/harness'
import { addAttemptNote } from './add-attempt-note'
import { addSittingIncident } from './add-sitting-incident'
import { deleteAttemptNote } from './delete-attempt-note'
import { deleteSittingIncident } from './delete-sitting-incident'
import { editAttemptNote } from './edit-attempt-note'
import { editSittingIncident } from './edit-sitting-incident'
import { INCIDENT_GONE, NOT_AUTHOR, NOTE_GONE, RECORD_GONE } from './note-action-result'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const email = (t: string) => `int-nia-${t}-${suffix}@test.local`
const MISSING = '00000000-0000-4000-a000-0000000000ff'
const NOTE_T = 'exam_attempt_notes'
const INC_T = 'exam_sitting_incidents'

let orgId: string
let refs: ReferenceIds
const userIds: string[] = []
const id = {} as Record<'adm' | 'insA' | 'insB' | 'stu', string>

type Scene = { sid: string; sess: string }

async function scene(): Promise<Scene> {
  const started = new Date(Date.now() - 2000).toISOString()
  const sitting = await admin
    .from('exam_sittings')
    .insert({
      organization_id: orgId,
      scheduled_at: new Date(Date.now() - 2000).toISOString(),
      mode: 'remote',
      invigilator_id: id.insA,
      created_by: id.adm,
      started_at: started,
      started_by: id.adm,
    })
    .select('id')
    .single()
  if (sitting.error || !sitting.data) throw new Error(`sitting: ${sitting.error?.message}`)
  const sid = sitting.data.id as string
  const cand = await admin
    .from('exam_sitting_candidates')
    .insert({ organization_id: orgId, sitting_id: sid, user_id: id.stu })
  if (cand.error) throw new Error(`candidate: ${cand.error.message}`)
  const entry = await admin
    .from('exam_sitting_entries')
    .insert({
      organization_id: orgId,
      sitting_id: sid,
      user_id: id.stu,
      subject_id: refs.subjectId,
    })
    .select('id')
    .single()
  if (entry.error || !entry.data) throw new Error(`entry: ${entry.error?.message}`)
  const sess = await admin
    .from('quiz_sessions')
    .insert({
      organization_id: orgId,
      student_id: id.stu,
      mode: 'internal_exam',
      subject_id: refs.subjectId,
      config: { pass_mark: 75, question_ids: [] },
      total_questions: 0,
      started_at: new Date(Date.now() - 3_600_000).toISOString(),
      ended_at: new Date(Date.now() - 1_800_000).toISOString(),
    })
    .select('id')
    .single()
  if (sess.error || !sess.data) throw new Error(`session: ${sess.error?.message}`)
  const code = await admin.from('internal_exam_codes').insert({
    code: `NI${suffix}${Math.random().toString(36).slice(2, 8)}`,
    subject_id: refs.subjectId,
    student_id: id.stu,
    issued_by: id.adm,
    organization_id: orgId,
    sitting_entry_id: entry.data.id,
    expires_at: new Date(Date.now() + 7_200_000).toISOString(),
    consumed_at: new Date().toISOString(),
    consumed_session_id: sess.data.id,
  })
  if (code.error) throw new Error(`code: ${code.error.message}`)
  return { sid, sess: sess.data.id as string }
}

async function reassign(sid: string, to: string) {
  const r = await admin.from('exam_sittings').update({ invigilator_id: to }).eq('id', sid)
  if (r.error) throw new Error(`reassign: ${r.error.message}`)
}

async function noteRows(sess: string) {
  const r = await admin.from(NOTE_T).select('*').eq('session_id', sess).order('created_at')
  if (r.error) throw new Error(r.error.message)
  return r.data as Record<string, unknown>[]
}
async function incRows(sid: string) {
  const r = await admin.from(INC_T).select('*').eq('sitting_id', sid).order('created_at')
  if (r.error) throw new Error(r.error.message)
  return r.data as Record<string, unknown>[]
}

async function seedNote(sc: Scene): Promise<string> {
  await signInAs(email('insA'), password)
  await expect(
    addAttemptNote({ sessionId: sc.sess, sittingId: sc.sid, text: 'seed note' }),
  ).resolves.toEqual({ success: true })
  return (await noteRows(sc.sess))[0]?.id as string
}
async function seedInc(sc: Scene): Promise<string> {
  await signInAs(email('insA'), password)
  await expect(
    addSittingIncident({ sittingId: sc.sid, category: 'other', text: 'seed incident' }),
  ).resolves.toEqual({ success: true })
  return (await incRows(sc.sid))[0]?.id as string
}

describe('invigilation note and incident actions (app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `int-nia ${suffix}`, slug: `int-nia-${suffix}` })
    const mk = async (t: keyof typeof id, role: 'admin' | 'instructor' | 'student') => {
      id[t] = await createTestUser({ admin, orgId, email: email(t), password, role })
      userIds.push(id[t])
    }
    await mk('adm', 'admin')
    await mk('insA', 'instructor')
    await mk('insB', 'instructor')
    await mk('stu', 'student')
    refs = await seedReferenceData({
      admin,
      subjectCode: `NI${suffix}`,
      subjectName: `Nia ${suffix}`,
      topicCode: `NI${suffix}-01`,
      topicName: `Nia Topic ${suffix}`,
    })
    const cfg = await admin.from('exam_configs').insert({
      organization_id: orgId,
      subject_id: refs.subjectId,
      enabled: true,
      total_questions: 10,
      time_limit_seconds: 1800,
      pass_mark: 75,
    })
    if (cfg.error) throw new Error(`exam_configs: ${cfg.error.message}`)
  })

  afterAll(async () => {
    const errors: string[] = []
    const noteDel = await admin.from(NOTE_T).delete().eq('organization_id', orgId)
    if (noteDel.error) errors.push(`${NOTE_T}: ${noteDel.error.message}`)
    const incDel = await admin.from(INC_T).delete().eq('organization_id', orgId)
    if (incDel.error) errors.push(`${INC_T}: ${incDel.error.message}`)
    if (errors.length === 0) {
      try {
        await cleanupTestData({ admin, orgId, userIds })
      } catch (e) {
        errors.push(`cleanupTestData: ${e instanceof Error ? e.message : String(e)}`)
      }
      if (errors.length === 0 && refs) {
        try {
          await cleanupReferenceData({ admin, refs: [refs] })
        } catch (e) {
          errors.push(`cleanupReferenceData: ${e instanceof Error ? e.message : String(e)}`)
        }
      }
    }
    if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
  })

  describe('attempt notes', () => {
    it('adds a note', async () => {
      const sc = await scene()
      await signInAs(email('insA'), password)
      await expect(
        addAttemptNote({ sessionId: sc.sess, sittingId: sc.sid, text: 'hello' }),
      ).resolves.toEqual({ success: true })
      const rows = await noteRows(sc.sess)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ note: 'hello', author_id: id.insA, deleted_at: null })
    })

    it('edits a note and sets edited_at', async () => {
      const sc = await scene()
      const noteId = await seedNote(sc)
      await expect(
        editAttemptNote({ noteId, sittingId: sc.sid, text: 'changed' }),
      ).resolves.toEqual({ success: true })
      const row = (await noteRows(sc.sess))[0]
      expect(row).toMatchObject({ note: 'changed' })
      expect(row?.edited_at).not.toBeNull()
    })

    it('soft-deletes a note; the row remains', async () => {
      const sc = await scene()
      const noteId = await seedNote(sc)
      await expect(deleteAttemptNote({ noteId, sittingId: sc.sid })).resolves.toEqual({
        success: true,
      })
      const rows = await noteRows(sc.sess)
      expect(rows).toHaveLength(1)
      expect(rows[0]?.deleted_at).not.toBeNull()
    })

    it('NOT_AUTHOR after reassignment: new invigilator edits and deletes', async () => {
      const sc = await scene()
      const noteId = await seedNote(sc)
      await reassign(sc.sid, id.insB)
      await signInAs(email('insB'), password)
      await expect(editAttemptNote({ noteId, sittingId: sc.sid, text: 'hijack' })).resolves.toEqual(
        { success: false, error: NOT_AUTHOR },
      )
      await expect(deleteAttemptNote({ noteId, sittingId: sc.sid })).resolves.toEqual({
        success: false,
        error: NOT_AUTHOR,
      })
      const row = (await noteRows(sc.sess))[0]
      expect(row).toMatchObject({ note: 'seed note', deleted_at: null })
    })

    it('RECORD_GONE for the author reassigned away', async () => {
      const sc = await scene()
      const noteId = await seedNote(sc)
      await reassign(sc.sid, id.insB)
      await signInAs(email('insA'), password)
      await expect(editAttemptNote({ noteId, sittingId: sc.sid, text: 'late' })).resolves.toEqual({
        success: false,
        error: RECORD_GONE,
      })
      await expect(deleteAttemptNote({ noteId, sittingId: sc.sid })).resolves.toEqual({
        success: false,
        error: RECORD_GONE,
      })
    })

    it('NOTE_GONE for the author after a soft delete', async () => {
      const sc = await scene()
      const noteId = await seedNote(sc)
      await expect(deleteAttemptNote({ noteId, sittingId: sc.sid })).resolves.toEqual({
        success: true,
      })
      await expect(editAttemptNote({ noteId, sittingId: sc.sid, text: 'again' })).resolves.toEqual({
        success: false,
        error: NOTE_GONE,
      })
      await expect(deleteAttemptNote({ noteId, sittingId: sc.sid })).resolves.toEqual({
        success: false,
        error: NOTE_GONE,
      })
    })

    it('RECORD_GONE for a missing note id (RPC raises sitting_not_found)', async () => {
      const sc = await scene()
      await signInAs(email('insA'), password)
      await expect(
        editAttemptNote({ noteId: MISSING, sittingId: sc.sid, text: 'x' }),
      ).resolves.toEqual({ success: false, error: RECORD_GONE })
      await expect(deleteAttemptNote({ noteId: MISSING, sittingId: sc.sid })).resolves.toEqual({
        success: false,
        error: RECORD_GONE,
      })
    })
  })

  describe('sitting incidents', () => {
    it('adds an incident', async () => {
      const sc = await scene()
      await signInAs(email('insA'), password)
      await expect(
        addSittingIncident({ sittingId: sc.sid, category: 'technical', text: 'power cut' }),
      ).resolves.toEqual({ success: true })
      const rows = await incRows(sc.sid)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        category: 'technical',
        author_id: id.insA,
        deleted_at: null,
      })
    })

    it('edits an incident and sets edited_at', async () => {
      const sc = await scene()
      const incidentId = await seedInc(sc)
      await expect(
        editSittingIncident({
          incidentId,
          sittingId: sc.sid,
          category: 'disturbance',
          text: 'changed',
        }),
      ).resolves.toEqual({ success: true })
      const row = (await incRows(sc.sid))[0]
      expect(row).toMatchObject({ category: 'disturbance', incident_text: 'changed' })
      expect(row?.edited_at).not.toBeNull()
    })

    it('soft-deletes an incident; the row remains', async () => {
      const sc = await scene()
      const incidentId = await seedInc(sc)
      await expect(deleteSittingIncident({ incidentId, sittingId: sc.sid })).resolves.toEqual({
        success: true,
      })
      const rows = await incRows(sc.sid)
      expect(rows).toHaveLength(1)
      expect(rows[0]?.deleted_at).not.toBeNull()
    })

    it('NOT_AUTHOR after reassignment: new invigilator edits and deletes', async () => {
      const sc = await scene()
      const incidentId = await seedInc(sc)
      await reassign(sc.sid, id.insB)
      await signInAs(email('insB'), password)
      await expect(
        editSittingIncident({ incidentId, sittingId: sc.sid, category: 'other', text: 'hijack' }),
      ).resolves.toEqual({ success: false, error: NOT_AUTHOR })
      await expect(deleteSittingIncident({ incidentId, sittingId: sc.sid })).resolves.toEqual({
        success: false,
        error: NOT_AUTHOR,
      })
      expect((await incRows(sc.sid))[0]).toMatchObject({
        incident_text: 'seed incident',
        deleted_at: null,
      })
    })

    it('RECORD_GONE for the author reassigned away', async () => {
      const sc = await scene()
      const incidentId = await seedInc(sc)
      await reassign(sc.sid, id.insB)
      await signInAs(email('insA'), password)
      await expect(
        editSittingIncident({ incidentId, sittingId: sc.sid, category: 'other', text: 'late' }),
      ).resolves.toEqual({ success: false, error: RECORD_GONE })
      await expect(deleteSittingIncident({ incidentId, sittingId: sc.sid })).resolves.toEqual({
        success: false,
        error: RECORD_GONE,
      })
    })

    it('INCIDENT_GONE for the author after a soft delete', async () => {
      const sc = await scene()
      const incidentId = await seedInc(sc)
      await expect(deleteSittingIncident({ incidentId, sittingId: sc.sid })).resolves.toEqual({
        success: true,
      })
      await expect(
        editSittingIncident({ incidentId, sittingId: sc.sid, category: 'other', text: 'again' }),
      ).resolves.toEqual({ success: false, error: INCIDENT_GONE })
      await expect(deleteSittingIncident({ incidentId, sittingId: sc.sid })).resolves.toEqual({
        success: false,
        error: INCIDENT_GONE,
      })
    })

    it('RECORD_GONE for a missing incident id (RPC raises sitting_not_found)', async () => {
      const sc = await scene()
      await signInAs(email('insA'), password)
      await expect(
        editSittingIncident({
          incidentId: MISSING,
          sittingId: sc.sid,
          category: 'other',
          text: 'x',
        }),
      ).resolves.toEqual({ success: false, error: RECORD_GONE })
      await expect(
        deleteSittingIncident({ incidentId: MISSING, sittingId: sc.sid }),
      ).resolves.toEqual({ success: false, error: RECORD_GONE })
    })
  })
})
