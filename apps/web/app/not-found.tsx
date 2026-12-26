import { FileQuestion } from 'lucide-react'
import Link from 'next/link'
import { buttonVariants } from '@/components/ui/button-variants'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'

/**
 * Renders in the root layout, without the app shell, for each unmatched URL. That includes a
 * mistyped `/app/admin/*` path: `app/app/admin/not-found.tsx` serves only `notFound()` calls.
 * This file also renders for a `notFound()` call without a nearer `not-found.tsx`.
 * The link goes to `/`, because a visitor can be signed out here. `proxy.ts` sends a signed-in
 * visitor from `/` to `/app/dashboard`.
 */
export default function NotFound() {
  return (
    <div className="grid min-h-dvh place-items-center px-gutter">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FileQuestion aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle as="h2">Page not found</EmptyTitle>
          <EmptyDescription>
            The page you are looking for does not exist or has moved.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Link href="/" className={buttonVariants({ variant: 'outline' })}>
            Go to home
          </Link>
        </EmptyContent>
      </Empty>
    </div>
  )
}
