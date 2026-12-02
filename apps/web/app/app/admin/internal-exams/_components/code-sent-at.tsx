import { Check } from 'lucide-react'
import { formatUtc } from '@/lib/utils/format-utc'

/** The #905 "code was emailed" indicator. */
export function CodeSentAt({ sentAt }: Readonly<{ sentAt: string }>) {
  return (
    <span className="flex items-center gap-1 text-caption text-muted-foreground">
      <Check aria-hidden="true" className="size-icon-sm" />
      {`Sent ${formatUtc(sentAt, { dateStyle: 'short', timeStyle: 'short' })}`}
    </span>
  )
}
