import { describe, expect, it } from 'vitest'
import type { DocSearchEntry } from '@/lib/docs/pages'
import { moveActive, searchDocs, searchOptions, splitMatches } from './search-docs'

const entry = (over: Partial<DocSearchEntry> & { slug: string }): DocSearchEntry => ({
  title: over.slug,
  summary: '',
  sections: [],
  ...over,
})

describe('splitMatches', () => {
  it('returns one plain part for an empty needle', () => {
    expect(splitMatches('Exam rules', '')).toEqual([{ text: 'Exam rules', match: false }])
  })

  it('marks every match and keeps the original case', () => {
    expect(splitMatches('Exam and exam', 'exam')).toEqual([
      { text: 'Exam', match: true },
      { text: ' and ', match: false },
      { text: 'exam', match: true },
    ])
  })

  it('returns one plain part when nothing matches', () => {
    expect(splitMatches('Roles', 'xyz')).toEqual([{ text: 'Roles', match: false }])
  })
})

describe('searchDocs', () => {
  const entries = [
    entry({ slug: 'sec', sections: [{ id: 's', heading: 'Intro', text: 'about the exam' }] }),
    entry({ slug: 'sum', summary: 'An exam guide' }),
    entry({ slug: 'tit', title: 'Exam' }),
  ]

  it('returns nothing for a blank query', () => {
    expect(searchDocs(entries, '   ')).toEqual([])
  })

  it('ranks title before summary before section text', () => {
    expect(searchDocs(entries, 'EXAM').map((hit) => hit.slug)).toEqual(['tit', 'sum', 'sec'])
  })

  it('keeps list order inside one rank', () => {
    const list = [
      entry({ slug: 'one', title: 'exam one' }),
      entry({ slug: 'two', title: 'exam two' }),
    ]
    expect(searchDocs(list, 'exam').map((hit) => hit.slug)).toEqual(['one', 'two'])
  })

  it('drops pages without a match', () => {
    expect(searchDocs([entry({ slug: 'none', title: 'Roles' })], 'exam')).toEqual([])
  })

  it('shows at most three matching sections per page', () => {
    const sections = ['a', 'b', 'c', 'd'].map((id) => ({ id, heading: `Exam ${id}`, text: '' }))
    const [hit] = searchDocs([entry({ slug: 'p', sections })], 'exam')
    expect(hit?.sections.map((s) => s.id)).toEqual(['a', 'b', 'c'])
  })

  it('sets the summary to null when only the title matches', () => {
    const [hit] = searchDocs([entry({ slug: 'p', title: 'Exam', summary: 'Other' })], 'exam')
    expect(hit?.summary).toBeNull()
  })

  it('cuts a long section text to an excerpt around the match', () => {
    const text = `${'word '.repeat(40)}exam ${'tail '.repeat(40)}`
    const [hit] = searchDocs(
      [entry({ slug: 'p', sections: [{ id: 's', heading: 'H', text }] })],
      'exam',
    )
    const snippet = hit?.sections[0]?.snippet.map((part) => part.text).join('') ?? ''
    expect(snippet.startsWith('… ')).toBe(true)
    expect(snippet.endsWith(' …')).toBe(true)
    expect(snippet).toContain('exam')
    expect(snippet.length).toBeLessThan(text.length)
  })

  it('starts the excerpt at the match when no space precedes it', () => {
    const text = `${'x'.repeat(60)}keyword tail`
    const [hit] = searchDocs(
      [entry({ slug: 'p', sections: [{ id: 's', heading: 'H', text }] })],
      'keyword',
    )
    const snippet = hit?.sections[0]?.snippet.map((part) => part.text).join('') ?? ''
    expect(snippet).toContain('keyword')
    expect(snippet.startsWith('… keyword')).toBe(true)
  })

  it('starts the excerpt after the last space before a match inside a long word', () => {
    const text = `${'x'.repeat(30)} ${'y'.repeat(40)}keyword tail`
    const [hit] = searchDocs(
      [entry({ slug: 'p', sections: [{ id: 's', heading: 'H', text }] })],
      'keyword',
    )
    const snippet = hit?.sections[0]?.snippet.map((part) => part.text).join('') ?? ''
    expect(snippet).toContain('keyword')
    expect(snippet.startsWith('… y')).toBe(true)
  })

  it('keeps a short section text whole', () => {
    const [hit] = searchDocs(
      [entry({ slug: 'p', sections: [{ id: 's', heading: 'H', text: 'the exam day' }] })],
      'exam',
    )
    expect(hit?.sections[0]?.snippet.map((part) => part.text).join('')).toBe('the exam day')
  })
})

describe('searchOptions', () => {
  it('lists each page followed by its sections', () => {
    const hits = searchDocs(
      [entry({ slug: 'p', title: 'Exam', sections: [{ id: 's', heading: 'Exam', text: '' }] })],
      'exam',
    )
    expect(searchOptions(hits)).toEqual([
      { key: 'p', slug: 'p' },
      { key: 'p--s', slug: 'p', sectionId: 's' },
    ])
  })
})

describe('moveActive', () => {
  it('moves by one step', () => {
    expect(moveActive(1, 1, 5)).toBe(2)
    expect(moveActive(1, -1, 5)).toBe(0)
  })

  it('stops at both ends', () => {
    expect(moveActive(0, -1, 5)).toBe(0)
    expect(moveActive(4, 1, 5)).toBe(4)
  })

  it('returns 0 for an empty list', () => {
    expect(moveActive(0, 1, 0)).toBe(0)
  })
})
