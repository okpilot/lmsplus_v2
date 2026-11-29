import { useState } from 'react'
import type { AdmitContext } from '../_components/roster-table'
import { admitSubject, canAdmit } from '../_utils/admit'
import type { RosterRow } from '../queries'

export type AdmitErrorHandler = (entryId: string, subject: string, message: string | null) => void
export type AdmitRowError = { entryId: string; text: string }
type RowError = { entryId: string; subject: string; message: string }

export function useAdmitError(
  rows: readonly RosterRow[],
  admit: AdmitContext | null,
): [AdmitRowError | null, AdmitErrorHandler] {
  const [error, setError] = useState<RowError | null>(null)
  const report: AdmitErrorHandler = (entryId, subject, message) =>
    setError((cur) => {
      if (message !== null) return { entryId, subject, message }
      return cur?.entryId === entryId ? null : cur
    })
  const row = error && rows.find((r) => r.entryId === error.entryId)
  const live = error && row && admit && canAdmit(row, admit.status)
  return [
    live
      ? {
          entryId: row.entryId,
          text: `${admitSubject(row.name, row.subjectShort)}: ${error.message}`,
        }
      : null,
    report,
  ]
}
