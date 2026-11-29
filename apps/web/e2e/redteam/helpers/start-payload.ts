import { expect } from '@playwright/test'
import type { getAdminClient } from '../../helpers/supabase'

type Admin = ReturnType<typeof getAdminClient>

export interface StartedRow {
  session_id: string
  question_ids: string[]
  total_questions: number
  pass_mark: number
  time_limit_seconds: number
  started_at: string
}

export async function expectStartPayload(
  admin: Admin,
  orgId: string,
  subjectId: string,
  studentId: string,
  started: StartedRow,
): Promise<void> {
  const { data: cfg, error: cfgErr } = await admin
    .from('exam_configs')
    .select('id, time_limit_seconds, total_questions, pass_mark')
    .eq('organization_id', orgId)
    .eq('subject_id', subjectId)
    .eq('enabled', true)
    .is('deleted_at', null)
    .single()
  expect(cfgErr).toBeNull()
  if (!cfg) throw new Error('no active exam config')
  expect(started.time_limit_seconds).toBe(cfg.time_limit_seconds)
  expect(started.total_questions).toBe(cfg.total_questions)
  expect(started.pass_mark).toBe(cfg.pass_mark)
  expect(started.question_ids).toHaveLength(cfg.total_questions)
  const { data: row, error: rowErr } = await admin
    .from('quiz_sessions')
    .select('config, student_id, started_at, total_questions, time_limit_seconds')
    .eq('id', started.session_id)
    .single()
  expect(rowErr).toBeNull()
  if (!row) throw new Error('no session row')
  const snap = row.config as { question_ids: string[]; exam_config_id: string; pass_mark: number }
  expect(snap.question_ids).toEqual(started.question_ids)
  expect(snap.exam_config_id).toBe(cfg.id)
  expect(snap.pass_mark).toBe(started.pass_mark)
  expect(row.total_questions).toBe(started.total_questions)
  expect(row.time_limit_seconds).toBe(started.time_limit_seconds)
  expect(row.student_id).toBe(studentId)
  expect(Date.parse(row.started_at as string)).toBe(Date.parse(started.started_at))
}
