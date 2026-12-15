import { readFile } from 'node:fs/promises'
import path from 'node:path'
import manifest from '@/content/docs/pages.json'
import { expandDocDirectives } from './roadmap-list'

export const REPO_URL = 'https://github.com/okpilot/lmsplus_v2'

export type DocSectionId = 'start' | 'students' | 'admin' | 'account' | 'planned'

export type DocStatus = 'live' | 'building' | 'planned'

export type DocPageMeta = {
  slug: string
  title: string
  section: string
  status: DocStatus
  issues: number[]
}

type ManifestPage = Omit<DocPageMeta, 'status'> & { status: string }

export type DocSection = { id: string; heading: string; body: string }

export type DocContent = {
  /** The line under the title: what the feature does. */
  summary: string
  /** `## ` sections in file order. */
  sections: DocSection[]
}

export type DocSearchEntry = {
  slug: string
  title: string
  summary: string
  /** Section text without Markdown marks. */
  sections: { id: string; heading: string; text: string }[]
}

export const DOC_SECTIONS: { id: DocSectionId; label: string }[] = [
  { id: 'start', label: 'Start' },
  { id: 'students', label: 'For students' },
  { id: 'admin', label: 'For administrators' },
  { id: 'account', label: 'Account and access' },
  { id: 'planned', label: 'Planned' },
]

export const DEFAULT_DOC_SLUG = 'overview'

const DOCS_DIR = path.join(process.cwd(), 'content', 'docs')
const SITE_TITLE = 'Docs · LMS Plus'

const toStatus = (status: string): DocStatus =>
  status === 'live' || status === 'building' ? status : 'planned'

/** Pages in list order: section order, then manifest order. */
export function listDocPages(): DocPageMeta[] {
  const source: ManifestPage[] = manifest.pages
  const pages: DocPageMeta[] = source.map((page) => ({
    slug: page.slug,
    title: page.title,
    section: page.section,
    status: toStatus(page.status),
    issues: page.issues,
  }))
  return DOC_SECTIONS.flatMap(({ id }) => pages.filter((page) => page.section === id))
}

export type DocNavGroup = {
  id: string
  label: string
  pages: { slug: string; title: string }[]
}

/** Pages grouped by section for the menu. */
export function listDocNavGroups(): DocNavGroup[] {
  const pages = listDocPages()
  return DOC_SECTIONS.map(({ id, label }) => ({
    id,
    label,
    pages: pages.filter((page) => page.section === id).map(({ slug, title }) => ({ slug, title })),
  }))
}

export function findDocPage(slug: string): DocPageMeta | undefined {
  return listDocPages().find((page) => page.slug === slug)
}

/** Browser tab title of a docs page. */
export function docPageTitle(slug: string): string {
  const page = findDocPage(slug)
  return page ? `${page.title} · ${SITE_TITLE}` : SITE_TITLE
}

/** Anchor id of a `## ` heading. */
export function headingId(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

/** Markdown body as plain text for search. */
function plainText(markdown: string): string {
  return markdown
    .replace(/^\s*\|?[\s:|-]+\|\s*$/gm, ' ')
    .replace(/^\s*(?:[-*]|\d+\.)\s+/gm, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function parseDocMarkdown(markdown: string): DocContent {
  const lines = markdown.replace(/^\s*# .*\n?/, '').split('\n')
  const blocks: { heading: string | null; lines: string[] }[] = [{ heading: null, lines: [] }]
  for (const line of lines) {
    const match = /^## (.+)$/.exec(line)
    if (match?.[1]) blocks.push({ heading: match[1].trim(), lines: [] })
    else blocks.at(-1)?.lines.push(line)
  }
  const [intro, ...rest] = blocks
  const sections = rest.map((block) => ({
    id: headingId(block.heading ?? ''),
    heading: block.heading ?? '',
    body: block.lines.join('\n').trim(),
  }))
  return { summary: intro?.lines.join('\n').trim() ?? '', sections }
}

/** The slug is used in the file path only after it matches a manifest entry. */
async function readDocMarkdown(page: DocPageMeta): Promise<string> {
  const markdown = await readFile(path.join(DOCS_DIR, `${page.slug}.md`), 'utf8')
  const planned = listDocPages().filter((row) => row.status === 'planned')
  return expandDocDirectives(markdown, planned)
}

export async function getDocPage(
  slug: string,
): Promise<{ meta: DocPageMeta; content: DocContent } | null> {
  const meta = findDocPage(slug)
  if (!meta) return null
  return { meta, content: parseDocMarkdown(await readDocMarkdown(meta)) }
}

export function getAdjacentDocPages(slug: string): {
  previous: DocPageMeta | null
  next: DocPageMeta | null
} {
  const pages = listDocPages()
  const index = pages.findIndex((page) => page.slug === slug)
  if (index === -1) return { previous: null, next: null }
  return { previous: pages[index - 1] ?? null, next: pages[index + 1] ?? null }
}

export async function buildDocSearchIndex(): Promise<DocSearchEntry[]> {
  return Promise.all(
    listDocPages().map(async (page) => {
      const { summary, sections } = parseDocMarkdown(await readDocMarkdown(page))
      return {
        slug: page.slug,
        title: page.title,
        summary: plainText(summary),
        sections: sections.map(({ id, heading, body }) => ({ id, heading, text: plainText(body) })),
      }
    }),
  )
}
