import { Skeleton } from '@/components/ui/skeleton'

export default function IdentityLoading() {
  return (
    <main className="flex min-h-screen items-center justify-center px-gutter py-section">
      <Skeleton className="h-skeleton-card-lg w-full max-w-reading rounded-card" />
    </main>
  )
}
