import { describe, expect, it, vi } from 'vitest'
import {
  docPageTitle,
  findDocPage,
  getAdjacentDocPages,
  getDocPage,
  headingId,
  listDocNavGroups,
  listDocPages,
  parseDocMarkdown,
} from './pages'

vi.mock('@/content/docs/pages.json', () => {
  const page = (slug: string, section: string, status: string) => ({
    slug,
    title: `Title ${slug}`,
    section,
    status,
    issues: [],
  })
  return {
    default: {
      pages: [
        page('plan-a', 'planned', 'planned'),
        page('stu-a', 'students', 'live'),
        page('overview', 'start', 'live'),
        page('roles', 'start', 'building'),
        page('odd', 'admin', 'draft'),
      ],
    },
  }
})

describe('listDocPages', () => {
  it('orders by section, then by manifest order', () => {
    expect(listDocPages().map((page) => page.slug)).toEqual([
      'overview',
      'roles',
      'stu-a',
      'odd',
      'plan-a',
    ])
  })

  it('keeps the building status', () => {
    expect(findDocPage('roles')?.status).toBe('building')
  })

  it('keeps the live status', () => {
    expect(findDocPage('overview')?.status).toBe('live')
  })

  it('treats an unknown status as planned', () => {
    expect(findDocPage('odd')?.status).toBe('planned')
  })
})

describe('findDocPage', () => {
  it('returns the page of a known slug', () => {
    expect(findDocPage('stu-a')?.title).toBe('Title stu-a')
  })

  it('returns undefined for an unknown slug', () => {
    expect(findDocPage('nope')).toBeUndefined()
  })
})

describe('docPageTitle', () => {
  it('adds the site title to the page title', () => {
    expect(docPageTitle('overview')).toBe('Title overview · Docs · LMS Plus')
  })

  it('falls back to the site title for an unknown slug', () => {
    expect(docPageTitle('nope')).toBe('Docs · LMS Plus')
  })
})

describe('headingId', () => {
  it('lowercases and joins words with a hyphen', () => {
    expect(headingId('Who can use it')).toBe('who-can-use-it')
  })

  it('drops punctuation and edge hyphens', () => {
    expect(headingId('  What is "VFR RT"? ')).toBe('what-is-vfr-rt')
  })
})

describe('parseDocMarkdown', () => {
  const markdown =
    '# Title\n\nSummary line.\n\n## First part\n\nBody one.\n\n## Second, part!\n\nBody two.\n'

  it('takes the text before the first section as the summary', () => {
    expect(parseDocMarkdown(markdown).summary).toBe('Summary line.')
  })

  it('splits sections at second-level headings with anchor ids', () => {
    expect(parseDocMarkdown(markdown).sections).toEqual([
      { id: 'first-part', heading: 'First part', body: 'Body one.' },
      { id: 'second-part', heading: 'Second, part!', body: 'Body two.' },
    ])
  })

  it('returns no sections for a page without second-level headings', () => {
    expect(parseDocMarkdown('# T\n\nOnly summary.')).toEqual({
      summary: 'Only summary.',
      sections: [],
    })
  })
})

describe('getDocPage', () => {
  it('returns the meta and the parsed content of a known page', async () => {
    const page = await getDocPage('overview')
    expect(page?.meta.slug).toBe('overview')
    expect(page?.content.summary).not.toBe('')
    expect(page?.content.sections.length).toBeGreaterThan(0)
  })

  it('returns null for an unknown slug', async () => {
    expect(await getDocPage('nope')).toBeNull()
  })

  it('returns null for a path traversal slug', async () => {
    expect(await getDocPage('../x')).toBeNull()
  })
})

describe('getAdjacentDocPages', () => {
  it('returns the neighbours in list order', () => {
    const { previous, next } = getAdjacentDocPages('roles')
    expect(previous?.slug).toBe('overview')
    expect(next?.slug).toBe('stu-a')
  })

  it('has no previous page at the start', () => {
    expect(getAdjacentDocPages('overview').previous).toBeNull()
  })

  it('has no next page at the end', () => {
    expect(getAdjacentDocPages('plan-a').next).toBeNull()
  })

  it('returns no neighbours for an unknown slug', () => {
    expect(getAdjacentDocPages('nope')).toEqual({ previous: null, next: null })
  })
})

describe('listDocNavGroups', () => {
  it('returns every section in order, with empty groups kept', () => {
    expect(listDocNavGroups().map((group) => group.id)).toEqual([
      'start',
      'students',
      'admin',
      'account',
      'planned',
    ])
    expect(listDocNavGroups().find((group) => group.id === 'account')?.pages).toEqual([])
  })

  it('lists the slug and title of each page in its group', () => {
    expect(listDocNavGroups()[0]?.pages).toEqual([
      { slug: 'overview', title: 'Title overview' },
      { slug: 'roles', title: 'Title roles' },
    ])
  })
})
