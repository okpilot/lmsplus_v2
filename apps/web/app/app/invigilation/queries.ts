import type { Database } from '@repo/db/types'
import { notFound, redirect } from 'next/navigation'
import { PAGE_SIZE } from '@/app/app/admin/internal-exams/pagination'
import { ENTRY_STATUSES, type EntryStatus } from '@/app/app/admin/internal-exams/sittings/types'
import { requireStaff } from '@/lib/auth/require-staff'
import { type EndActor, type EndReason, toEndActor, toEndReason } from '@/lib/utils/ended-label'
import type { SittingMode } from '@/lib/utils/sitting-mode-label'
import { isSittingStatus, type SittingStatus } from '@/lib/utils/sitting-status'
import { LoadFailure } from './load-failure'
import type { SittingScope } from './sitting-scopes'
import { staffOrLoadFailure } from './staff-or-load-failure'

/** Postgres `int` ceiling for `p_offset`; a larger page snaps to the last page instead of overflowing. */
const MAX_PAGE = Math.floor(2_147_483_647 / PAGE_SIZE)

type SittingCountsData = {
  candidates: number
  unstartedCodes: number
  running: number
  finished: number
}

export type SittingListRow = SittingCountsData & {
  id: string
  scheduledAt: string
  status: SittingStatus
  mode: SittingMode
  invigilatorName: string
}

export type SittingDetail = SittingListRow & { notDue: boolean }

type Supabase = Awaited<ReturnType<typeof requireStaff>>['supabase']

function toStatus(v: string): SittingStatus {
  if (!isSittingStatus(v)) throw new Error(`Unknown sitting status: ${v}`)
  return v
}

function toMode(v: string): SittingMode {
  if (v !== 'remote' && v !== 'in_person') throw new Error(`Unknown sitting mode: ${v}`)
  return v
}

export function loadFailure(label: string, message: string): never {
  if (message === 'sitting_not_found') notFound()
  if (message === 'not_authenticated') redirect('/')
  if (message === 'not_staff') redirect('/app/dashboard')
  console.error(`[invigilation] ${label}:`, message)
  throw new LoadFailure(`Failed to load ${label}`)
}

async function fetchPage(supabase: Supabase, scope: SittingScope, page: number) {
  const { data, error } = await supabase.rpc('list_my_invigilation_sittings', {
    p_scope: scope,
    p_limit: PAGE_SIZE,
    p_offset: (page - 1) * PAGE_SIZE,
  })
  if (error) loadFailure('sittings', error.message)
  return data ?? []
}

type ListRowData = Awaited<ReturnType<typeof fetchPage>>[number]

function mapRow(r: ListRowData): SittingListRow {
  return {
    id: r.sitting_id,
    scheduledAt: r.scheduled_at,
    status: toStatus(r.status),
    mode: toMode(r.mode),
    invigilatorName: r.invigilator_name,
    candidates: r.candidates,
    unstartedCodes: r.unstarted_codes,
    running: r.running,
    finished: r.finished,
  }
}

function pageOf(
  data: ListRowData[],
  page: number,
): { rows: SittingListRow[]; totalCount: number; page: number } {
  return { rows: data.map(mapRow), totalCount: Number(data[0]?.total_count ?? 0), page }
}

function validPage(page: number): number {
  return Number.isInteger(page) && page > 0 ? Math.min(page, MAX_PAGE) : 1
}

/** Staff-scoped sittings by scope, paged alike; an out-of-range page snaps to the last page. */
export async function listMySittings(scope: SittingScope, requestedPage = 1) {
  const { supabase } = await requireStaff()
  const page = validPage(requestedPage)
  const data = await fetchPage(supabase, scope, page)
  if (data.length > 0 || page === 1) return pageOf(data, page)

  const first = await fetchPage(supabase, scope, 1)
  const totalCount = Number(first[0]?.total_count ?? 0)
  const last = Math.max(1, Math.ceil(totalCount / PAGE_SIZE))
  if (last === 1) return pageOf(first, 1)
  const target = Math.min(page, last)
  return pageOf(await fetchPage(supabase, scope, target), target)
}

export async function getSitting(id: string): Promise<SittingDetail> {
  const { supabase } = await staffOrLoadFailure()
  const { data, error } = await supabase.rpc('get_invigilation_sitting', { p_sitting_id: id })
  if (error) loadFailure('sitting', error.message)
  const r = data?.[0]
  if (!r) notFound()
  return {
    id: r.sitting_id,
    scheduledAt: r.scheduled_at,
    status: toStatus(r.status),
    mode: toMode(r.mode),
    invigilatorName: r.invigilator_name,
    candidates: r.candidates,
    unstartedCodes: r.unstarted_codes,
    running: r.running,
    finished: r.finished,
    notDue: r.not_due,
  }
}

const ROSTER_LIMIT = 500

export type RosterRow = {
  entryId: string
  userId: string
  name: string
  subjectShort: string
  status: EntryStatus
  sessionId: string | null
  startedAtMs: number | null
  totalQuestions: number | null
  answeredCount: number | null
  timeLimitSeconds: number | null
  lastActivity: string | null
  score: number | null
  passed: boolean | null
  admittedAt: string | null
  noteCount: number
  endReason: EndReason | null
  endActor: EndActor | null
  endReasonText: string | null
  endedAt: string | null
  subjectName: string
  email: string | null
  code: string | null
  codeExpiresAt: string | null
  codeEmailedAt: string | null
  extraSeconds: number
}

function toEntryStatus(v: string): EntryStatus {
  const found = ENTRY_STATUSES.find((s) => s === v)
  if (!found) throw new Error(`Unknown entry status: ${v}`)
  return found
}

function toMs(iso: string | null): number | null {
  if (iso === null) return null
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? null : ms
}

type RpcRosterRow = Database['public']['Functions']['list_invigilation_roster']['Returns'][number]

function toRosterRow(r: RpcRosterRow): RosterRow {
  const endReason = toEndReason(r.end_reason)
  return {
    entryId: r.entry_id,
    userId: r.user_id,
    name: r.full_name,
    subjectShort: r.subject_short,
    status: toEntryStatus(r.status),
    sessionId: r.session_id,
    startedAtMs: toMs(r.started_at),
    totalQuestions: r.total_questions,
    answeredCount: r.answered_count,
    timeLimitSeconds: r.time_limit_seconds,
    lastActivity: r.last_activity,
    score: r.status === 'finished' && r.score !== null ? Number(r.score) : null,
    passed: r.status === 'finished' ? r.passed : null,
    admittedAt: r.admitted_at ?? null,
    noteCount: r.note_count ?? 0,
    endReason,
    endActor: toEndActor(r.end_actor),
    endReasonText: endReason === null ? null : (r.end_reason_text ?? null),
    endedAt: r.ended_at ?? null,
    subjectName: r.subject_name,
    email: r.email ?? null,
    code: r.code ?? null,
    codeExpiresAt: r.code_expires_at ?? null,
    codeEmailedAt: r.code_emailed_at ?? null,
    extraSeconds: r.extra_seconds,
  }
}

export async function getRoster(
  sittingId: string,
): Promise<{ rows: RosterRow[]; totalCount: number }> {
  const { supabase } = await staffOrLoadFailure()
  const { data, error } = await supabase.rpc('list_invigilation_roster', {
    p_sitting_id: sittingId,
    p_limit: ROSTER_LIMIT,
    p_offset: 0,
  })
  if (error) loadFailure('roster', error.message)
  const list = data ?? []
  return { rows: list.map(toRosterRow), totalCount: Number(list[0]?.total_count ?? 0) }
}
