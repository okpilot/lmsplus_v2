import Link from 'next/link'
import { PageHeader } from '@/components/ui/heading'
import { roleLabel } from '@/lib/constants/roles'
import { dateOfBirthGap, formatDateOfBirth } from '@/lib/identity/date-of-birth-label'
import { formatRelativeTime } from '../../../_components/student-table-helpers'
import type { StudentDetail } from '../../../types'

type Props = Readonly<{ student: StudentDetail }>

function dateOfBirthText(student: StudentDetail): string {
  const gap = dateOfBirthGap({ ...student, confirmedAt: student.dateOfBirthConfirmedAt })
  if (!student.dateOfBirth) return gap ?? ''
  const date = `Date of birth: ${formatDateOfBirth(student.dateOfBirth)}`
  return gap ? `${date} · ${gap}` : date
}

export function StudentHeader({ student }: Readonly<Props>) {
  const attributes = [
    student.courses.join(', '),
    roleLabel(student.role),
    student.deletedAt ? 'Inactive' : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className="space-y-stack">
      <nav className="text-caption text-muted-foreground">
        <Link href="/app/admin/dashboard" className="hover:text-foreground hover:underline">
          Dashboard
        </Link>
        <span className="mx-1.5">/</span>
        <span className="text-foreground">{student.fullName ?? 'Student'}</span>
      </nav>

      <PageHeader
        title={student.fullName ?? 'Unnamed Student'}
        description={
          <>
            {student.email}
            <span className="block text-caption">{attributes}</span>
          </>
        }
      />

      <p className="text-caption text-muted-foreground">{dateOfBirthText(student)}</p>
      <p className="text-caption text-muted-foreground">
        Last active: {formatRelativeTime(student.lastActiveAt)}
      </p>
    </div>
  )
}
