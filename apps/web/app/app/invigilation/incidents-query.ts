import { INCIDENT_CATEGORIES, type IncidentCategory } from '@repo/db/schema'
import type { Database } from '@repo/db/types'
import { loadFailure } from './queries'
import { staffOrLoadFailure } from './staff-or-load-failure'

const INCIDENT_PAGE = 50

export type IncidentRow = {
  id: string
  category: IncidentCategory
  text: string
  authorId: string
  authorName: string
  createdAt: string
  editedAt: string | null
  editedByName: string | null
}

export type Incidents = { rows: IncidentRow[]; totalCount: number }

type RpcIncident = Database['public']['Functions']['list_sitting_incidents']['Returns'][number]

function toCategory(v: string): IncidentCategory {
  const found = INCIDENT_CATEGORIES.find((c) => c === v)
  if (!found) throw new Error(`Unknown incident category: ${v}`)
  return found
}

function toRow(r: RpcIncident): IncidentRow {
  return {
    id: r.id,
    category: toCategory(r.category),
    text: r.incident_text,
    authorId: r.author_id,
    authorName: r.author_name,
    createdAt: r.created_at,
    editedAt: r.edited_at ?? null,
    editedByName: r.edited_by_name ?? null,
  }
}

/** The newest `INCIDENT_PAGE` live incidents of a sitting and the live total. */
export async function getIncidents(sittingId: string): Promise<Incidents> {
  const { supabase } = await staffOrLoadFailure()
  const { data, error } = await supabase.rpc('list_sitting_incidents', {
    p_sitting_id: sittingId,
  })
  if (error) loadFailure('incidents', error.message)
  const list = data ?? []
  return {
    rows: list.slice(0, INCIDENT_PAGE).map(toRow),
    totalCount: Number(list[0]?.total_count ?? 0),
  }
}
