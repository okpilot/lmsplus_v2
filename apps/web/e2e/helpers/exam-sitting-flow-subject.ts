import { adminIds, type FlowSubject } from './exam-sitting-flow-seed'
import { getAdminClient } from './supabase'
import { makeSyllabusE2eCode } from './syllabus-cleanup'

const PREFIX = 'exam-sitting-flow-subject'
const SUBJECT_NAME = 'E2E Flow Subject'
const SUBJECT_SHORT = 'E2EFLW'
const QUESTION_PREFIX = 'E2E-FLOW-'
const QUESTION_COUNT = 3

type Admin = ReturnType<typeof getAdminClient>
type Ids = { adminId: string; orgId: string }
type Syllabus = { topicId: string; subtopicId: string }

function fail(what: string, error: { message: string } | null): never {
  throw new Error(`${PREFIX} ${what}: ${error?.message ?? 'no data'}`)
}

async function insertSubject(admin: Admin): Promise<FlowSubject> {
  const res = await admin
    .from('easa_subjects')
    .insert({
      code: makeSyllabusE2eCode(),
      name: SUBJECT_NAME,
      short: SUBJECT_SHORT,
      sort_order: 999,
    })
    .select('id, short, name, course_id')
    .single()
  if (res.error || !res.data) fail('subject insert', res.error)
  const { id, short, name, course_id } = res.data
  return { id, short, name, courseId: course_id }
}

async function insertSyllabus(admin: Admin, subjectId: string): Promise<Syllabus> {
  const topic = await admin
    .from('easa_topics')
    .insert({ subject_id: subjectId, code: 'E2E-01', name: 'E2E Flow Topic', sort_order: 1 })
    .select('id')
    .single()
  if (topic.error || !topic.data) fail('topic insert', topic.error)
  const sub = await admin
    .from('easa_subtopics')
    .insert({
      topic_id: topic.data.id,
      code: 'E2E-01-01',
      name: 'E2E Flow Subtopic',
      sort_order: 1,
    })
    .select('id')
    .single()
  if (sub.error || !sub.data) fail('subtopic insert', sub.error)
  return { topicId: topic.data.id, subtopicId: sub.data.id }
}

async function insertQuestions(
  admin: Admin,
  ids: Ids,
  subjectId: string,
  syllabus: Syllabus,
): Promise<void> {
  const bank = await admin
    .from('question_banks')
    .select('id')
    .eq('organization_id', ids.orgId)
    .is('deleted_at', null)
    .single()
  if (bank.error || !bank.data) fail('question bank lookup', bank.error)
  const rows = Array.from({ length: QUESTION_COUNT }, (_, i) => ({
    organization_id: ids.orgId,
    bank_id: bank.data.id,
    question_number: `${QUESTION_PREFIX}${i + 1}`,
    subject_id: subjectId,
    topic_id: syllabus.topicId,
    subtopic_id: syllabus.subtopicId,
    question_text: `E2E flow question ${i + 1}: pick the correct option.`,
    options: [
      { id: 'a', text: 'Correct' },
      { id: 'b', text: 'Wrong one' },
      { id: 'c', text: 'Wrong two' },
      { id: 'd', text: 'Wrong three' },
    ],
    correct_option_id: 'a',
    explanation_text: 'Option a is correct.',
    difficulty: 'medium',
    status: 'active',
    created_by: ids.adminId,
  }))
  const res = await admin.from('questions').insert(rows)
  if (res.error) fail('questions insert', res.error)
}

async function insertConfig(
  admin: Admin,
  orgId: string,
  subjectId: string,
  topicId: string,
): Promise<void> {
  const cfg = await admin
    .from('exam_configs')
    .insert({
      organization_id: orgId,
      subject_id: subjectId,
      enabled: true,
      total_questions: QUESTION_COUNT,
      time_limit_seconds: 3600,
      pass_mark: 75,
    })
    .select('id')
    .single()
  if (cfg.error || !cfg.data) fail('exam config insert', cfg.error)
  const dist = await admin.from('exam_config_distributions').insert([
    {
      exam_config_id: cfg.data.id,
      topic_id: topicId,
      subtopic_id: null,
      question_count: QUESTION_COUNT,
    },
  ])
  if (dist.error) fail('distribution insert', dist.error)
}

/** Own subject, topic, subtopic, 3 questions and enabled config for the sitting flow spec; clears killed-run leftovers first. */
export async function seedFlowSubject(): Promise<FlowSubject> {
  await cleanupFlowSubject()
  const admin = getAdminClient()
  const ids = await adminIds(admin)
  const subject = await insertSubject(admin)
  const syllabus = await insertSyllabus(admin, subject.id)
  await insertQuestions(admin, ids, subject.id, syllabus)
  await insertConfig(admin, ids.orgId, subject.id, syllabus.topicId)
  return subject
}

// Live flow subjects plus soft-deleted ones that still own a config; only subjects with something left to clean.
// A soft-deleted subject with no config keeps at most soft-deleted topics or subtopics (the subject soft delete is the last write).
async function findFlowSubjectIds(admin: Admin, orgId: string): Promise<string[]> {
  const live = await admin
    .from('easa_subjects')
    .select('id')
    .like('code', 'E2E-%')
    .eq('name', SUBJECT_NAME)
    .is('deleted_at', null)
  if (live.error) fail('subject lookup', live.error)
  const withConfig = await admin
    .from('exam_configs')
    .select('subject_id, easa_subjects!inner(code, name)')
    .eq('organization_id', orgId)
    .eq('easa_subjects.name', SUBJECT_NAME)
    .like('easa_subjects.code', 'E2E-%')
  if (withConfig.error) fail('config subject lookup', withConfig.error)
  return [
    ...new Set([
      ...(live.data ?? []).map((s) => s.id),
      ...(withConfig.data ?? []).map((c) => c.subject_id),
    ]),
  ]
}

async function deleteFlowConfigs(admin: Admin, orgId: string): Promise<void> {
  const subjectIds = await findFlowSubjectIds(admin, orgId)
  if (subjectIds.length === 0) return
  // Hard delete is the exam_configs teardown pattern; distributions go by cascade.
  const del = await admin
    .from('exam_configs')
    .delete()
    .eq('organization_id', orgId)
    .in('subject_id', subjectIds)
  if (del.error) fail('exam config delete', del.error)
}

async function softDeleteFlowQuestions(admin: Admin, orgId: string): Promise<void> {
  const res = await admin
    .from('questions')
    .update({ deleted_at: new Date().toISOString() })
    .eq('organization_id', orgId)
    .like('question_number', `${QUESTION_PREFIX}%`)
    .is('deleted_at', null)
  if (res.error) fail('questions soft delete', res.error)
}

async function softDeleteFlowSyllabus(admin: Admin, orgId: string): Promise<void> {
  const subjectIds = await findFlowSubjectIds(admin, orgId)
  if (subjectIds.length === 0) return
  const topics = await admin
    .from('easa_topics')
    .select('id')
    .in('subject_id', subjectIds)
    .is('deleted_at', null)
  if (topics.error) fail('topic lookup', topics.error)
  const topicIds = (topics.data ?? []).map((t) => t.id)
  const now = new Date().toISOString()
  if (topicIds.length > 0) {
    const subs = await admin
      .from('easa_subtopics')
      .update({ deleted_at: now })
      .in('topic_id', topicIds)
      .is('deleted_at', null)
    if (subs.error) fail('subtopics soft delete', subs.error)
  }
  const tops = await admin
    .from('easa_topics')
    .update({ deleted_at: now })
    .in('subject_id', subjectIds)
    .is('deleted_at', null)
  if (tops.error) fail('topics soft delete', tops.error)
  const subj = await admin
    .from('easa_subjects')
    .update({ deleted_at: now })
    .in('id', subjectIds)
    .is('deleted_at', null)
  if (subj.error) fail('subject soft delete', subj.error)
}

/** Removes the flow subject's config (hard) and its questions, subtopics, topics and subject (soft). Every step runs; errors are thrown together. */
export async function cleanupFlowSubject(): Promise<void> {
  const admin = getAdminClient()
  const errors: string[] = []
  const collect = (e: unknown) => errors.push(e instanceof Error ? e.message : String(e))
  try {
    const { orgId } = await adminIds(admin)
    const steps = [
      () => deleteFlowConfigs(admin, orgId),
      () => softDeleteFlowQuestions(admin, orgId),
      () => softDeleteFlowSyllabus(admin, orgId),
    ]
    for (const step of steps) {
      try {
        await step()
      } catch (e) {
        collect(e)
      }
    }
  } catch (e) {
    collect(e)
  }
  if (errors.length > 0) throw new Error(`${PREFIX} cleanup: ${errors.join('; ')}`)
}
