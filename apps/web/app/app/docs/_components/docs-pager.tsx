import { ArrowLeft, ArrowRight } from 'lucide-react'
import Link from 'next/link'
import { buttonVariants } from '@/components/ui/button-variants'
import { getAdjacentDocPages } from '@/lib/docs/pages'
import { docHref } from '../_utils/doc-paths'

type LinkProps = { slug: string; title: string; direction: 'previous' | 'next' }

const BUTTON = buttonVariants({ variant: 'outline', size: 'sm' })

function PagerLink({ slug, title, direction }: Readonly<LinkProps>) {
  const isNext = direction === 'next'
  return (
    <Link
      href={docHref(slug)}
      rel={isNext ? 'next' : 'prev'}
      aria-label={`${isNext ? 'Next' : 'Previous'}: ${title}`}
      className={isNext ? `${BUTTON} ml-auto` : BUTTON}
    >
      {!isNext && <ArrowLeft aria-hidden />}
      {title}
      {isNext && <ArrowRight aria-hidden />}
    </Link>
  )
}

export function DocsPager({ slug }: Readonly<{ slug: string }>) {
  const { previous, next } = getAdjacentDocPages(slug)
  return (
    <nav aria-label="Previous and next page" className="flex flex-wrap gap-stack-sm">
      {previous && <PagerLink slug={previous.slug} title={previous.title} direction="previous" />}
      {next && <PagerLink slug={next.slug} title={next.title} direction="next" />}
    </nav>
  )
}
