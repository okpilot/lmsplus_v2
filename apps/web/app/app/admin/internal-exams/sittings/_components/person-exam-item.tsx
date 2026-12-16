import Link from 'next/link'
import { StatusText } from '@/components/kit/status-text'
import { CardListRow } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { endReasonDetail } from '@/lib/utils/ended-label'
import { CodeSentAt } from '../../_components/code-sent-at'
import { entryFacts, entryStatusText, showsCode } from '../_utils/entry-text'
import { nextStep } from '../_utils/next-step'
import type { RosterEntry } from '../types'
import { CopyCodeButton } from './copy-code-button'
import { ExamRowMenu } from './exam-row-menu'

type Props = {
  sittingId: string
  personName: string
  deactivated: boolean
  entry: RosterEntry
  editable: boolean
  /** The header line already states the shared validity. */
  sharedExpiry: boolean
}

const ROW = 'flex items-start gap-2 lg:items-center lg:gap-4'
const VIEW_ROW =
  'relative has-[a:hover]:bg-accent has-[a:focus-visible]:outline-solid has-[a:focus-visible]:outline-focus has-[a:focus-visible]:-outline-offset-focus has-[a:focus-visible]:outline-ring'

function Code({ entry, who }: Readonly<{ entry: RosterEntry; who: string }>) {
  if (!showsCode(entry) || entry.code === null)
    return <span className="text-muted-foreground">—</span>
  return (
    <>
      <div className="flex items-center gap-1">
        <code className="font-medium tracking-code">{entry.code}</code>
        <CopyCodeButton code={entry.code} label={`Copy code for ${who}`} />
      </div>
      {entry.codeEmailedAt !== null && <CodeSentAt sentAt={entry.codeEmailedAt} />}
    </>
  )
}

function ExamSubject({
  entry,
  viewHref,
}: Readonly<{ entry: RosterEntry; viewHref: string | null }>) {
  const subject = (
    <>
      <span className="text-muted-foreground">{entry.subjectShort}</span>{' '}
      <span>{entry.subjectName}</span>
    </>
  )
  if (viewHref === null) return subject
  return (
    <Link href={viewHref} prefetch={false} className="outline-none after:absolute after:inset-0">
      {subject}
      <span className="sr-only"> – view attempt</span>
    </Link>
  )
}

function ExamFacts({
  entry,
  personName,
  sharedExpiry,
}: Readonly<{ entry: RosterEntry; personName: string; sharedExpiry: boolean }>) {
  const status = entryStatusText(entry)
  const caption = entryFacts(entry, { sharedExpiry })
  const endDetail = endReasonDetail(entry.endReason, entry.endReasonText)
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 lg:contents">
      <div className="flex w-col-lg shrink-0 flex-col items-start gap-1">
        <Code entry={entry} who={`${entry.subjectShort}, ${personName}`} />
      </div>
      <div className="min-w-0 lg:w-col-xl lg:shrink-0">
        <StatusText label={status.label} tone={status.tone} caption={caption || undefined} />
        {endDetail !== null && (
          <p className="relative z-sticky text-caption text-muted-foreground whitespace-pre-wrap wrap-anywhere w-fit">
            {endDetail}
          </p>
        )}
      </div>
    </div>
  )
}

/** One exam of an expanded person: subject, code, status, ⋯. */
export function PersonExamItem({
  entry,
  personName,
  sharedExpiry,
  sittingId,
  editable,
  deactivated,
}: Readonly<Props>) {
  const step = nextStep(entry, { editable, deactivated, sittingId })
  const viewHref = step?.kind === 'view' ? step.href : null
  return (
    <CardListRow className={cn(ROW, viewHref !== null && VIEW_ROW)}>
      <div className="flex min-w-0 flex-1 flex-col gap-1 lg:flex-row lg:items-center lg:gap-4">
        <div className="min-w-0 lg:flex-1">
          <ExamSubject entry={entry} viewHref={viewHref} />
        </div>
        <ExamFacts entry={entry} personName={personName} sharedExpiry={sharedExpiry} />
      </div>
      <div className="relative z-sticky shrink-0">
        <ExamRowMenu
          sittingId={sittingId}
          editable={editable}
          deactivated={deactivated}
          entry={entry}
          personName={personName}
        />
      </div>
    </CardListRow>
  )
}
