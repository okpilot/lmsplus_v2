import { StatusText } from '@/components/kit/status-text'
import { TableCell, TableRow } from '@/components/ui/table'
import { masteryTextClass } from '@/lib/utils/mastery-tone'
import type { DashboardStudent } from '../types'

export function formatRelativeTime(iso: string | null, now: number): string {
  if (!iso) return 'Never'
  const ts = new Date(iso).getTime()
  if (Number.isNaN(ts)) return 'Never'
  const diff = Math.max(0, now - ts)
  const mins = Math.floor(diff / 60_000)
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  const days = Math.floor(hrs / 24)
  return days < 30 ? `${days}d ago` : `${Math.floor(days / 30)}mo ago`
}

type StudentRowProps = Readonly<{
  /** The time of the server in ms. */
  now: number
  student: DashboardStudent
  onClick: () => void
}>

export function StudentRow({ now, student, onClick }: Readonly<StudentRowProps>) {
  return (
    <TableRow
      className={`cursor-pointer focus-visible:outline focus-visible:outline-focus focus-visible:-outline-offset-focus focus-visible:outline-ring${student.isActive ? '' : ' text-muted-foreground'}`}
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e: React.KeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onClick()
        }
      }}
    >
      <TableCell>
        <div className="font-medium">{student.fullName ?? '\u2014'}</div>
        <div className="text-caption text-muted-foreground">{student.email}</div>
      </TableCell>
      <TableCell>{formatRelativeTime(student.lastActiveAt, now)}</TableCell>
      <TableCell>{student.sessionCount}</TableCell>
      <TableCell>{student.avgScore !== null ? `${student.avgScore}%` : '\u2014'}</TableCell>
      <TableCell className={student.isActive ? masteryTextClass(student.mastery) : undefined}>
        {student.mastery}%
      </TableCell>
      <TableCell>
        {student.isActive ? (
          <StatusText label="Active" />
        ) : (
          <StatusText label="Inactive" className="text-muted-foreground" />
        )}
      </TableCell>
    </TableRow>
  )
}
