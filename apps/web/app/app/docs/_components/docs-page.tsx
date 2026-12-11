import { notFound } from 'next/navigation'
import { ProseP } from '@/components/kit/prose'
import { StatusText } from '@/components/kit/status-text'
import { EmptyNote } from '@/components/ui/empty'
import { Heading } from '@/components/ui/heading'
import { Link } from '@/components/ui/link'
import {
  type DocPageMeta,
  type DocSection,
  type DocStatus,
  getDocPage,
  REPO_URL,
} from '@/lib/docs/pages'
import { DocsMarkdown } from './docs-markdown'
import { DocsPager } from './docs-pager'
import { DocsToc } from './docs-toc'

const MIN_TOC_SECTIONS = 2
const COLUMN = 'mx-auto flex max-w-content flex-col px-gutter py-section'

type StatusLook = { label: string; tone: 'success' | 'progress' | 'pending'; note: string }

const STATUS: Record<DocStatus, StatusLook> = {
  live: {
    label: 'Live',
    tone: 'success',
    note: 'The full guide for this page is not written yet.',
  },
  building: { label: 'Being built', tone: 'progress', note: 'This feature is being built.' },
  planned: { label: 'Planned', tone: 'pending', note: 'This feature is planned.' },
}

function IssueLink({ issue }: Readonly<{ issue: number }>) {
  return (
    <Link href={`${REPO_URL}/issues/${issue}`} target="_blank" rel="noreferrer">
      #{issue}
    </Link>
  )
}

function DocStatusLine({ status, issues }: Readonly<Pick<DocPageMeta, 'status' | 'issues'>>) {
  const { label, tone } = STATUS[status]
  return (
    <p className="flex flex-wrap items-center gap-x-stack text-label">
      <StatusText label={label} tone={tone} />
      {issues.map((issue) => (
        <IssueLink key={issue} issue={issue} />
      ))}
    </p>
  )
}

function DocHeader({ meta, summary }: Readonly<{ meta: DocPageMeta; summary: string }>) {
  return (
    <header className="border-b border-border">
      <div className={`${COLUMN} gap-stack`}>
        <Heading level={1}>{meta.title}</Heading>
        <ProseP className="text-muted-foreground">{summary}</ProseP>
        <DocStatusLine status={meta.status} issues={meta.issues} />
      </div>
    </header>
  )
}

/** Shown in place of the sections of a page that has none. */
function EmptyBody({ status, issues }: Readonly<Pick<DocPageMeta, 'status' | 'issues'>>) {
  return (
    <EmptyNote variant="inline">
      {STATUS[status].note}
      {issues.length > 0 && ' See '}
      {issues.map((issue, index) => (
        <span key={issue}>
          {index > 0 && ', '}
          <IssueLink issue={issue} />
        </span>
      ))}
      {issues.length > 0 && '.'}
    </EmptyNote>
  )
}

function DocSections({ sections }: Readonly<{ sections: DocSection[] }>) {
  return sections.map((section) => (
    <section
      key={section.id}
      id={section.id}
      className="flex scroll-mt-(--docs-anchor-offset) flex-col gap-stack wide:scroll-mt-(--docs-anchor-offset-wide)"
    >
      <Heading level={2}>{section.heading}</Heading>
      <DocsMarkdown>{section.body}</DocsMarkdown>
    </section>
  ))
}

export async function DocsPage({ slug }: Readonly<{ slug: string }>) {
  const page = await getDocPage(slug)
  if (!page) notFound()
  const { meta, content } = page
  const hasToc = content.sections.length >= MIN_TOC_SECTIONS

  return (
    <article className={hasToc ? 'wide:pr-(--container-sidebar)' : undefined}>
      {hasToc && <DocsToc items={content.sections.map(({ id, heading }) => ({ id, heading }))} />}
      <DocHeader meta={meta} summary={content.summary} />
      <div className={`${COLUMN} gap-section`}>
        {content.sections.length === 0 && <EmptyBody status={meta.status} issues={meta.issues} />}
        <DocSections sections={content.sections} />
        <DocsPager slug={meta.slug} />
      </div>
    </article>
  )
}
