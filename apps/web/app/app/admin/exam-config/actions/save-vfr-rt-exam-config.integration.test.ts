// New query sites: easa_subjects, exam_configs, upsert_exam_config RPC, plus the readiness RT
// branch, the toggle and the upsert guard (real local Postgres, real requireAdmin + RLS).
import {
  createPart3Org,
  forceEndSession,
  getAdminClient,
  type Part3Org,
  startPart3Exam,
} from '@repo/db/test-helpers'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixtureSuffix, signInAs } from '@/lib/integration-support/harness'
import { saveVfrRtExamConfig } from './save-vfr-rt-exam-config'
import { toggleExamConfig } from './toggle-exam-config'
import { upsertExamConfig } from './upsert-exam-config'

const suffix = fixtureSuffix()
const admin = getAdminClient()
const S20 = 'There is no VFR RT exam to turn off. Turn on exam mode to save.'
const S18 = 'VFR RT exam settings are fixed. Use the VFR RT form.'
let orgA: Part3Org
let orgB: Part3Org

type Row = {
  id: string
  enabled: boolean
  total_questions: number
  time_limit_seconds: number
  pass_mark: number
  parts_config: unknown
  updated_at: string
}

async function activeRows(org: Part3Org): Promise<Row[]> {
  const { data, error } = await admin
    .from('exam_configs')
    .select('id, enabled, total_questions, time_limit_seconds, pass_mark, parts_config, updated_at')
    .eq('organization_id', org.orgId)
    .eq('subject_id', org.rtSubjectId)
    .is('deleted_at', null)
  if (error) throw new Error(`activeRows: ${error.message}`)
  return (data ?? []) as Row[]
}

async function onlyRow(org: Part3Org): Promise<Row> {
  const rows = await activeRows(org)
  expect(rows).toHaveLength(1)
  return rows[0] as Row
}

async function distributionRows(configId: string) {
  const { data, error } = await admin
    .from('exam_config_distributions')
    .select('id, topic_id, question_count')
    .eq('exam_config_id', configId)
    .order('question_count')
  if (error) throw new Error(`distributionRows: ${error.message}`)
  return data ?? []
}

const asA = () => signInAs(orgA.adminEmail, orgA.adminPassword)
const asB = () => signInAs(orgB.adminEmail, orgB.adminPassword)

describe('saveVfrRtExamConfig (app-layer integration)', () => {
  beforeAll(async () => {
    orgA = await createPart3Org(`sa${suffix}`)
    orgB = await createPart3Org(`sb${suffix}`)
  })

  afterAll(async () => {
    const errors: string[] = []
    for (const org of [orgA, orgB]) {
      try {
        await org?.cleanup()
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e))
      }
    }
    if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
  })

  describe('org A: pool, no config row', () => {
    it('step 1-2: refuses to turn off a row that does not exist and writes nothing', async () => {
      const before = await activeRows(orgA)
      expect(before).toHaveLength(1)
      const { data, error } = await admin
        .from('exam_configs')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', (before[0] as Row).id)
        .select('id')
      expect(error).toBeNull()
      expect(data).toHaveLength(1)
      await asA()
      expect(await saveVfrRtExamConfig({ subjectId: orgA.rtSubjectId, enabled: false })).toEqual({
        success: false,
        error: S20,
      })
      expect(await activeRows(orgA)).toHaveLength(0)
    })

    it('step 3: creates the row with the live total, 30 minutes, pass 75, default parts and no distributions', async () => {
      await asA()
      expect(await saveVfrRtExamConfig({ subjectId: orgA.rtSubjectId, enabled: true })).toEqual({
        success: true,
      })
      const row = await onlyRow(orgA)
      expect(row.enabled).toBe(true)
      expect(row.total_questions).toBe(25)
      expect(row.time_limit_seconds).toBe(1800)
      expect(row.pass_mark).toBe(75)
      expect(row.parts_config).toEqual({})
      expect(await distributionRows(row.id)).toHaveLength(0)
    })

    it('step 4: a student can start the exam and gets exactly the stored total', async () => {
      const row = await onlyRow(orgA)
      const session = await startPart3Exam(orgA)
      expect(session.question_ids).toHaveLength(row.total_questions)
      await forceEndSession(session.session_id)
    })

    it('step 5: turning it off changes only enabled', async () => {
      await asA()
      expect(await saveVfrRtExamConfig({ subjectId: orgA.rtSubjectId, enabled: false })).toEqual({
        success: true,
      })
      const row = await onlyRow(orgA)
      expect(row.enabled).toBe(false)
      expect([row.total_questions, row.time_limit_seconds, row.pass_mark]).toEqual([25, 1800, 75])
    })

    it('step 6: refuses to turn on once a Part 3 sub-topic is short, and the check matches the start RPC', async () => {
      const victim = orgA.mcIds[0]
      const { data, error } = await admin
        .from('questions')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', victim as string)
        .select('id')
      expect(error).toBeNull()
      expect(data).toHaveLength(1)

      await asA()
      const saved = await saveVfrRtExamConfig({ subjectId: orgA.rtSubjectId, enabled: true })
      expect(saved.success).toBe(false)
      if (saved.success) return
      expect(saved.error).toMatch(
        /^Cannot turn on exam mode\. .*Short: Part 3, P3_NUMBERS .+: 1 questions, 2 needed\./,
      )

      const toggled = await toggleExamConfig({ subjectId: orgA.rtSubjectId, enabled: true })
      expect(toggled).toEqual({ success: false, error: saved.error })
      expect((await onlyRow(orgA)).enabled).toBe(false)

      const { error: enableErr } = await admin
        .from('exam_configs')
        .update({ enabled: true })
        .eq('id', (await onlyRow(orgA)).id)
      expect(enableErr).toBeNull()
      await expect(startPart3Exam(orgA)).rejects.toThrow(/insufficient_questions_for_vfr_rt_exam/)
    })
  })

  describe('org B: hand-seeded and legacy rows', () => {
    it('step 7: the card toggle turns a row without distributions off and on again', async () => {
      await asB()
      expect(await toggleExamConfig({ subjectId: orgB.rtSubjectId, enabled: false })).toEqual({
        success: true,
      })
      expect((await onlyRow(orgB)).enabled).toBe(false)
      await asB()
      expect(await toggleExamConfig({ subjectId: orgB.rtSubjectId, enabled: true })).toEqual({
        success: true,
      })
      expect((await onlyRow(orgB)).enabled).toBe(true)
    })

    it('step 8: saving an existing row changes only enabled and keeps its values and distributions', async () => {
      const row = await onlyRow(orgB)
      const { error: updErr } = await admin
        .from('exam_configs')
        .update({ total_questions: 12, time_limit_seconds: 3600, pass_mark: 60, enabled: false })
        .eq('id', row.id)
      expect(updErr).toBeNull()
      const { error: distErr } = await admin.from('exam_config_distributions').insert([
        { exam_config_id: row.id, topic_id: orgB.p1TopicId, question_count: 5 },
        { exam_config_id: row.id, topic_id: orgB.p2TopicId, question_count: 7 },
      ])
      expect(distErr).toBeNull()
      const before = await onlyRow(orgB)
      const distBefore = await distributionRows(row.id)
      expect(distBefore).toHaveLength(2)

      await asB()
      expect(await saveVfrRtExamConfig({ subjectId: orgB.rtSubjectId, enabled: true })).toEqual({
        success: true,
      })

      const after = await onlyRow(orgB)
      expect(after.id).toBe(row.id)
      expect(after.enabled).toBe(true)
      expect([after.total_questions, after.time_limit_seconds, after.pass_mark]).toEqual([
        12, 3600, 60,
      ])
      expect(new Date(after.updated_at).getTime()).toBeGreaterThan(
        new Date(before.updated_at).getTime(),
      )
      expect(await distributionRows(row.id)).toEqual(distBefore)
    })

    it('step 9: the generic save refuses RT and leaves the row unchanged', async () => {
      const before = await onlyRow(orgB)
      await asB()
      const result = await upsertExamConfig({
        subjectId: orgB.rtSubjectId,
        enabled: true,
        totalQuestions: 5,
        timeLimitSeconds: 600,
        passMark: 50,
        distributions: [{ topicId: orgB.p1TopicId, questionCount: 5 }],
      })
      expect(result).toEqual({ success: false, error: S18 })
      expect(await onlyRow(orgB)).toEqual(before)
    })

    it('step 10: refuses a subject that is not VFR RT', async () => {
      const { data, error } = await admin
        .from('easa_subjects')
        .select('id')
        .neq('code', 'RT')
        .is('deleted_at', null)
        .limit(1)
        .single()
      expect(error).toBeNull()
      await asB()
      expect(
        await saveVfrRtExamConfig({ subjectId: (data as { id: string }).id, enabled: true }),
      ).toEqual({ success: false, error: 'Invalid input' })
    })
  })
})
