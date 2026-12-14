import { ArrowLeft, ArrowRight } from 'lucide-react'
import Link from 'next/link'
import { bareButtonVariants } from '@/components/ui/button-variants'
import { getAdjacentDocPages } from '@/lib/docs/pages'
import { docHref } from '../_utils/doc-paths'

type LinkProps = { slug: string; title: string; direction: 'previous' | 'next' }

const BOX = `flex flex-col gap-stack-xs rounded-card bg-card p-card ring-surface ring-border hover:bg-muted ${bareButtonVariants()}`

function PagerLink({ slug, title, direction }: Readonly<LinkProps>) {
  const isNext = direction === 'next'
  const label = isNext ? 'Next' : 'Previous'
  return (
    <Link
      href={docHref(slug)}
      rel={isNext ? 'next' : 'prev'}
      aria-label={`${label}: ${title}`}
      className={`${BOX} ${isNext ? 'items-end text-right sm:col-start-2' : 'text-left'}`}
    >
      <span className="inline-flex items-center gap-1 text-caption text-muted-foreground">
        {!isNext && <ArrowLeft aria-hidden className="size-icon-sm" />}
        {label}
        {isNext && <ArrowRight aria-hidden className="size-icon-sm" />}
      </span>
      <span className="text-label-strong">{title}</span>
    </Link>
  )
}

export function DocsPager({ slug }: Readonly<{ slug: string }>) {
  const { previous, next } = getAdjacentDocPages(slug)
  return (
    <nav
      aria-label="Previous and next page"
      className="grid grid-cols-1 gap-stack-sm sm:grid-cols-2"
    >
      {previous && <PagerLink slug={previous.slug} title={previous.title} direction="previous" />}
      {next && <PagerLink slug={next.slug} title={next.title} direction="next" />}
    </nav>
  )
}
