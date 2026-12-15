import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { KEY_SURFACE } from './kbd'

type Props = { children?: ReactNode; className?: string }

/** Running text: paragraphs and lists stop at the reading width; other children use the full width. */
export function Prose({ children, className }: Readonly<Props>) {
  return (
    <div data-slot="prose" className={cn('flex flex-col gap-stack-lg', className)}>
      {children}
    </div>
  )
}

export function ProseP({ children, className }: Readonly<Props>) {
  return <p className={cn('max-w-reading text-body leading-prose', className)}>{children}</p>
}

const LIST = 'flex max-w-reading flex-col gap-stack-xs pl-prose-indent text-body leading-prose'

export function ProseList({ children, ordered = false }: Readonly<Props & { ordered?: boolean }>) {
  return ordered ? (
    <ol className={`${LIST} list-decimal`}>{children}</ol>
  ) : (
    <ul className={`${LIST} list-disc`}>{children}</ul>
  )
}

export function ProseStrong({ children }: Readonly<Props>) {
  return <strong className="font-semibold">{children}</strong>
}

/** Inline code; the same surface as `Kbd`, without the key edge. */
export function ProseCode({ children }: Readonly<Props>) {
  return <code className={KEY_SURFACE}>{children}</code>
}
