import Link from 'next/link'
import { PageHeader } from '@/components/ui/heading'
import { roleLabel } from '@/lib/constants/roles'
import { dateOfBirthText } from '@/lib/identity/date-of-birth-label'
import { formatRelativeTime } from '../../../_components/student-table-helpers'
import type { StudentDetail } from '../../../types'

type Props = Readonly<{ student: StudentDetail }>

export function StudentHeader({ student }: Readonly<Props>) {
  const attributes = [
    student.courses.join(', '),
    roleLabel(student.role),
    student.deletedAt ? 'Inactive' : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const birthDate = dateOfBirthText({ ...student, confirmedAt: student.dateOfBirthConfirmedAt })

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

      {birthDate !== null && <p className="text-caption text-muted-foreground">{birthDate}</p>}
      <p className="text-caption text-muted-foreground">
        Last active: {formatRelativeTime(student.lastActiveAt, Date.now())}
      </p>
    </div>
  )
}
