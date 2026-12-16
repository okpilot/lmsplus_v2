import Link from 'next/link'
import { buttonVariants } from '@/components/ui/button-variants'
import { SITTING_BASE, SITTING_ROOT } from '../../sittings/types'

type Props = Readonly<{ sittingId?: string }>

export function AdminInternalExamReportFooter({ sittingId }: Readonly<Props>) {
  return (
    <div className="flex justify-center">
      <Link
        href={sittingId ? `${SITTING_BASE}/${sittingId}` : `${SITTING_ROOT}?tab=attempts`}
        className={buttonVariants()}
      >
        {sittingId ? 'Back to sitting' : 'Back to Internal Exams'}
      </Link>
    </div>
  )
}
