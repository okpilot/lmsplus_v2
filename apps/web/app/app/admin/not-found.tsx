import Link from 'next/link'
import { buttonVariants } from '@/components/ui/button-variants'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@/components/ui/empty'

/**
 * Renders inside the app shell when a page under `/app/admin` calls `notFound()`. Without this file
 * the root boundary renders: it has no shell, and its link leads to the student dashboard.
 * A mistyped admin URL still gets the root boundary: Next.js sends each unmatched URL there.
 */
export default function AdminNotFound() {
  return (
    <div className="grid min-h-(--half-screen) place-items-center px-gutter">
      <Empty>
        <EmptyHeader>
          <EmptyTitle as="h2">Not found</EmptyTitle>
          <EmptyDescription>
            That admin record does not exist, or it has been removed.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Link href="/app/admin/dashboard" className={buttonVariants({ variant: 'outline' })}>
            Back to admin dashboard
          </Link>
        </EmptyContent>
      </Empty>
    </div>
  )
}
