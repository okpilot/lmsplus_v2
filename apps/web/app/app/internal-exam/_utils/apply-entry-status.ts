import type { AvailableInternalExam } from '../queries'

export type LiveEntryStatus = { admitted: boolean; sittingStatus: 'scheduled' | 'open' }

/** Overlays live status and admission on sitting rows; a sitting row absent from `live` is dropped. */
export function applyEntryStatus(
  rows: AvailableInternalExam[],
  live: Map<string, LiveEntryStatus>,
): AvailableInternalExam[] {
  return rows.flatMap((row) => {
    if (row.sitting === null) return [row]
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
