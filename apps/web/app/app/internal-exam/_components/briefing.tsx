import { sittingModeLabel } from '@/lib/utils/sitting-mode-label'
import type { AvailableInternalExam } from '../queries'

type Props = { row: AvailableInternalExam }

function Field({ label, value }: Readonly<{ label: string; value: string }>) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-caption whitespace-nowrap text-muted-foreground">{label}</dt>
      <dd className="text-body break-words">{value}</dd>
    </div>
  )
}

function formatTimeLimit(seconds: number): string {
  if (seconds < 60) return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  if (rest !== 0) return `${minutes} min ${rest} s`
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
}

export function Briefing({ row }: Readonly<Props>) {
  const { sitting, briefing } = row
  const subject = row.subjectShort ? `${row.subjectShort} — ${row.subjectName}` : row.subjectName
  return (
    <dl
      className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-inner bg-muted p-3 sm:grid-cols-2"
      data-testid="briefing"
    >
      <Field label="Subject" value={subject} />
      {briefing && <Field label="Questions" value={String(briefing.totalQuestions)} />}
      {briefing && <Field label="Time limit" value={formatTimeLimit(briefing.timeLimitSeconds)} />}
      {briefing && <Field label="Pass mark" value={`${briefing.passMark}%`} />}
      {sitting?.mode && <Field label="Mode" value={sittingModeLabel(sitting.mode)} />}
      <Field label="Permitted materials" value={sitting?.permittedMaterials ?? 'None'} />
    </dl>
  )
}
