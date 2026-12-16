import Link from 'next/link'
import { SITTING_BASE, SITTING_ROOT } from '../../sittings/types'

type Props = Readonly<{ studentName: string | null; sittingId?: string }>

const LINK = 'transition-colors hover:text-foreground'

export function AdminInternalExamReportHeader({ studentName, sittingId }: Readonly<Props>) {
  return (
    <nav className="flex items-center gap-1.5 text-caption text-muted-foreground">
      <Link href={sittingId ? SITTING_ROOT : `${SITTING_ROOT}?tab=attempts`} className={LINK}>
        Internal Exams
      </Link>
      <span>/</span>
      {sittingId ? (
        <>
          <Link href={`${SITTING_BASE}/${sittingId}`} className={LINK}>
            Sitting
          </Link>
          <span>/</span>
        </>
      ) : null}
      <span className="text-foreground">{studentName ?? 'Student'}</span>
    </nav>
  )
}
