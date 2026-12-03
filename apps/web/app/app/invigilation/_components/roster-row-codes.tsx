import { CodeSentAt } from '../../admin/internal-exams/_components/code-sent-at'
import { CopyCodeButton } from '../../admin/internal-exams/sittings/_components/copy-code-button'
import { showsSentMarker, validityCaption, visibleCode } from '../_utils/roster-cells'
import type { RosterRow } from '../queries'

/** Subject; the access code (admins), validity and sent marker (all staff). */
export function RosterRowCodes({ row }: Readonly<{ row: RosterRow }>) {
  const code = visibleCode(row)
  const validity = validityCaption(row)
  const sentAt = showsSentMarker(row) ? row.codeEmailedAt : null
  return (
    <>
      <p>Subject: {row.subjectName}</p>
      {(code !== null || validity !== '' || sentAt !== null) && (
        <div className="flex flex-wrap items-center gap-2">
          {code !== null && (
            <>
              <span>Code:</span>
              <code className="font-medium tracking-code">{code}</code>
              <CopyCodeButton
                code={code}
                label={`Copy code for ${row.subjectShort}, ${row.name}`}
              />
            </>
          )}
          {validity !== '' && <span>{validity}</span>}
          {sentAt !== null && <CodeSentAt sentAt={sentAt} />}
        </div>
      )}
    </>
  )
}
