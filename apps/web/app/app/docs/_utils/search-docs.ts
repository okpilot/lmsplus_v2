import type { DocSearchEntry } from '@/lib/docs/pages'

export type SnippetPart = { text: string; match: boolean }

export type DocSearchHit = {
  slug: string
  title: SnippetPart[]
  /** The summary near the match; null when the summary does not match. */
  summary: SnippetPart[] | null
  sections: { id: string; heading: SnippetPart[]; snippet: SnippetPart[] }[]
}

/** One row of the result list, in keyboard order. */
export type DocSearchOption = { key: string; slug: string; sectionId?: string }

const MAX_SECTIONS = 3
const BEFORE = 40
const AFTER = 90
const RANK_TITLE = 0
const RANK_SUMMARY = 1
const RANK_SECTION = 2

/** `text` cut into parts; a part with `match` equals the needle (case ignored). */
export function splitMatches(text: string, needle: string): SnippetPart[] {
  if (!needle) return [{ text, match: false }]
  const lower = text.toLowerCase()
  const parts: SnippetPart[] = []
  let from = 0
  for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, from)) {
    if (at > from) parts.push({ text: text.slice(from, at), match: false })
    parts.push({ text: text.slice(at, at + needle.length), match: true })
    from = at + needle.length
  }
  if (from < text.length) parts.push({ text: text.slice(from), match: false })
  return parts
}

function excerptStart(text: string, rawStart: number, at: number): number {
  if (rawStart === 0) return 0
  const next = text.indexOf(' ', rawStart)
  if (next !== -1 && next < at) return next + 1
  const previous = text.lastIndexOf(' ', at - 1)
  return previous === -1 ? at : previous + 1
}

/** The text near the first match, or the start of the text when only the heading matches. */
function excerpt(text: string, needle: string): string {
  const at = Math.max(text.toLowerCase().indexOf(needle), 0)
  const rawStart = Math.max(at - BEFORE, 0)
  const start = excerptStart(text, rawStart, at)
  const end = Math.min(at + needle.length + AFTER, text.length)
  return `${start > 0 ? '… ' : ''}${text.slice(start, end)}${end < text.length ? ' …' : ''}`
}

type RankedHit = { rank: number; hit: DocSearchHit }

function searchEntry(entry: DocSearchEntry, needle: string): RankedHit | null {
  const has = (text: string) => text.toLowerCase().includes(needle)
  const inTitle = has(entry.title)
  const inSummary = has(entry.summary)
  const sections = entry.sections
    .filter((section) => has(section.heading) || has(section.text))
    .slice(0, MAX_SECTIONS)
    .map(({ id, heading, text }) => ({
      id,
      heading: splitMatches(heading, needle),
      snippet: splitMatches(excerpt(text, needle), needle),
    }))
  if (sections.length === 0 && !inTitle && !inSummary) return null
  const summaryRank = inSummary ? RANK_SUMMARY : RANK_SECTION
  return {
    rank: inTitle ? RANK_TITLE : summaryRank,
    hit: {
      slug: entry.slug,
      title: splitMatches(entry.title, needle),
      summary: inSummary ? splitMatches(excerpt(entry.summary, needle), needle) : null,
      sections,
    },
  }
}

/** Pages that match the query: title matches first, then summary, then section text; list order inside a rank. */
export function searchDocs(entries: DocSearchEntry[], query: string): DocSearchHit[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  return entries
    .flatMap((entry) => searchEntry(entry, needle) ?? [])
    .sort((a, b) => a.rank - b.rank)
    .map(({ hit }) => hit)
}

/** The rows of the result list: each page, then its matching sections. */
export function searchOptions(hits: DocSearchHit[]): DocSearchOption[] {
  return hits.flatMap((hit) => [
    { key: hit.slug, slug: hit.slug },
    ...hit.sections.map(({ id }) => ({ key: `${hit.slug}--${id}`, slug: hit.slug, sectionId: id })),
  ])
}

/** The next highlighted row after an arrow key; stops at both ends. */
export function moveActive(index: number, step: 1 | -1, count: number): number {
  if (count === 0) return 0
  return Math.min(Math.max(index + step, 0), count - 1)
}
