import { useState } from 'react'
import { type AdmitContext, admitSubject, canAdmit } from '../_utils/admit'
import type { RosterRow } from '../queries'

export type AdmitErrorHandler = (entryId: string, message: string | null) => void
export type AdmitRowError = { entryId: string; text: string }
type RowError = Pick<RosterRow, 'status' | 'admittedAt'> & { entryId: string; message: string }

export function useAdmitError(
  rows: readonly RosterRow[],
  admit: AdmitContext | null,
): [AdmitRowError | null, AdmitErrorHandler] {
  const [error, setError] = useState<RowError | null>(null)
  const report: AdmitErrorHandler = (entryId, message) => {
    const at = rows.find((r) => r.entryId === entryId)
    setError((cur) => {
      if (message === null) return cur?.entryId === entryId ? null : cur
      return at ? { entryId, message, status: at.status, admittedAt: at.admittedAt } : cur
    })
  }
  const row = error && rows.find((r) => r.entryId === error.entryId)
  const live =
    error &&
    row &&
    admit &&
    canAdmit(row, admit.status) &&
    row.status === error.status &&
    row.admittedAt === error.admittedAt
  if (error && !live) setError(null)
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
