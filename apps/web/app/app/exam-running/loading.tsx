import { Skeleton } from '@/components/ui/skeleton'

export default function ExamRunningLoading() {
  return (
    <div className="mx-auto flex max-w-content flex-col gap-stack px-gutter py-section">
      <Skeleton className="h-skeleton-title w-skeleton-w" />
      <Skeleton className="h-skeleton-line w-skeleton-w-lg" />
    </div>
  )
}
