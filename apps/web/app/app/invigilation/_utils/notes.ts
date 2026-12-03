import { z } from 'zod'
import { formatUtc } from '@/lib/utils/format-utc'
import type { SittingStatus } from '@/lib/utils/sitting-status'
import type { Viewer } from '../[sittingId]/load-sitting-view'
import type { RosterRow } from '../queries'

export const NotesResponseSchema = z.object({
  notes: z.array(
    z.object({
      id: z.string(),
      text: z.string(),
      authorId: z.string(),
      authorName: z.string(),
      createdAt: z.string(),
      editedAt: z.string().nullable(),
      editedByName: z.string().nullable(),
    }),
  ),
  totalCount: z.number(),
})

export type AttemptNote = z.infer<typeof NotesResponseSchema>['notes'][number]

const WRITABLE: ReadonlySet<SittingStatus | null> = new Set(['open', 'closed'])

export function canAddNote(row: Pick<RosterRow, 'sessionId'>, status: SittingStatus): boolean {
  return row.sessionId !== null && WRITABLE.has(status)
}

export function canEndAttempt(
  row: Pick<RosterRow, 'status' | 'sessionId'>,
  status: SittingStatus,
): boolean {
  return row.status === 'running' && canAddNote(row, status)
}

export function canLogIncident(status: SittingStatus | null): boolean {
  return WRITABLE.has(status)
}

export function canManageSitting(viewer: Pick<Viewer, 'role'> | null | undefined): boolean {
  return viewer?.role === 'admin'
}

export function notesSuffix(n: number): string {
  return n > 0 ? ` · Notes (${n})` : ''
}

export function isStale(loadedTotal: number, noteCount: number): boolean {
  return loadedTotal !== noteCount
}

export function canModifyRecord(
  viewer: Viewer | null,
  authorId: string,
  status: SittingStatus | null,
): boolean {
  if (viewer === null || !WRITABLE.has(status)) return false
  return viewer.role === 'admin' || viewer.userId === authorId
}

const TIME = { hour: '2-digit', minute: '2-digit', second: '2-digit' } as const

export function noteTime(iso: string): string {
  return formatUtc(iso, TIME)
}

export function editedCaption(editedAt: string | null, editedByName: string | null): string {
  if (editedAt === null) return ''
  return `Edited ${noteTime(editedAt)}${editedByName ? ` by ${editedByName}` : ''}`
}
