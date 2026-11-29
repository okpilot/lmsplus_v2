import type { AvailableInternalExam } from '../queries'

export type LiveEntryStatus = { admitted: boolean; sittingStatus: 'scheduled' | 'open' }

/** Overlays live status and admission on scheduled/open sitting rows; one absent from `live` is dropped. */
export function applyEntryStatus(
  rows: AvailableInternalExam[],
  live: Map<string, LiveEntryStatus>,
): AvailableInternalExam[] {
  return rows.flatMap((row) => {
    const current = row.sitting?.status
    if (!row.sitting || (current !== 'scheduled' && current !== 'open')) return [row]
    const status = live.get(row.id)
    if (!status) return []
    return [
      {
        ...row,
        admitted: status.admitted,
        sitting: { ...row.sitting, status: status.sittingStatus },
      },
    ]
  })
}
