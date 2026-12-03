import { CodeSentAt } from '../../admin/internal-exams/_components/code-sent-at'
import { CopyCodeButton } from '../../admin/internal-exams/sittings/_components/copy-code-button'
import { codeValidity, visibleCode } from '../_utils/roster-cells'
import type { RosterRow } from '../queries'

/** Subject, and for admins the access code with its validity and sent marker. */
export function RosterRowCodes({
  row,
  sharedExpiry,
}: Readonly<{ row: RosterRow; sharedExpiry: boolean }>) {
  const code = visibleCode(row)
  const validity = code === null ? '' : codeValidity(row, sharedExpiry)
  return (
    <>
      <p>Subject: {row.subjectName}</p>
      {code !== null && (
        <div className="flex flex-wrap items-center gap-2">
          <span>Code:</span>
          <code className="font-mono text-foreground">{code}</code>
          <CopyCodeButton code={code} label={`Copy code for ${row.name}`} />
          {validity !== '' && <span>{validity}</span>}
          {row.codeEmailedAt !== null && <CodeSentAt sentAt={row.codeEmailedAt} />}
        </div>
      )}
    </>
  )
}
