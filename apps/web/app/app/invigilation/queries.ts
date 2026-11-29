import { notFound } from 'next/navigation'
import { PAGE_SIZE } from '@/app/app/admin/internal-exams/pagination'
import { requireStaff } from '@/lib/auth/require-staff'
import type { SittingMode } from '@/lib/utils/sitting-mode-label'
import { isSittingStatus, type SittingStatus } from '@/lib/utils/sitting-status'
import type { SittingScope } from './sitting-scopes'

const UNPAGED_LIMIT = 100

/** Postgres `int` ceiling for `p_offset`; a larger page snaps to the last page instead of overflowing. */
const MAX_PAGE = Math.floor(2_147_483_647 / PAGE_SIZE)

export type SittingCountsData = {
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

export type SittingDetail = SittingListRow & { permittedMaterials: string | null }

type Supabase = Awaited<ReturnType<typeof requireStaff>>['supabase']

function toStatus(v: string): SittingStatus {
  if (!isSittingStatus(v)) throw new Error(`Unknown sitting status: ${v}`)
  return v
}

function toMode(v: string): SittingMode {
  if (v !== 'remote' && v !== 'in_person') throw new Error(`Unknown sitting mode: ${v}`)
  return v
}

function loadFailure(label: string, message: string): never {
  if (message === 'sitting_not_found') notFound()
  console.error(`[invigilation] ${label}:`, message)
  throw new Error(`Failed to load ${label}`)
}

async function fetchPage(supabase: Supabase, scope: SittingScope, page: number) {
  const limit = scope === 'past' ? PAGE_SIZE : UNPAGED_LIMIT
  const { data, error } = await supabase.rpc('list_my_invigilation_sittings', {
    p_scope: scope,
    p_limit: limit,
    p_offset: (page - 1) * limit,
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

/** Staff-scoped sittings by scope. Only Past is paged; an out-of-range page snaps to the last page. */
export async function listMySittings(scope: SittingScope, requestedPage = 1) {
  const { supabase } = await requireStaff()
  if (scope !== 'past') return pageOf(await fetchPage(supabase, scope, 1), 1)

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
  const { supabase } = await requireStaff()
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
    permittedMaterials: r.permitted_materials,
    candidates: r.candidates,
    unstartedCodes: r.unstarted_codes,
    running: r.running,
    finished: r.finished,
  }
}
