import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const EXTRA_SLUG = 'zz-test-planned'
const EXTRA_TITLE = 'ZZ Test Planned Feature'

type Entry = { slug: string; title: string; status: string; issues?: number[] }
type Manifest = { pages: Entry[] }

function realManifest(): Manifest {
  try {
    return JSON.parse(
      readFileSync(join(__dirname, '..', '..', 'content', 'docs', 'pages.json'), 'utf8'),
    ) as Manifest
  } catch {
    return { pages: [] }
  }
}

function withExtra(base: Manifest): Manifest {
  const template = base.pages.find((p) => p.status === 'planned') ?? {
    slug: '',
    title: '',
    status: 'planned',
  }
  const extra = { ...template, slug: EXTRA_SLUG, title: EXTRA_TITLE, issues: [9999] }
  return { ...base, pages: [...base.pages, extra] }
}

vi.mock('../../content/docs/pages.json', async () => {
  const { readFileSync: read } = await import('node:fs')
  const { join: j } = await import('node:path')
  let base: Manifest = { pages: [] }
  try {
    base = JSON.parse(
      read(j(__dirname, '..', '..', 'content', 'docs', 'pages.json'), 'utf8'),
    ) as Manifest
  } catch {}
  const mocked = {
    ...base,
    pages: [
      ...base.pages,
      {
        ...(base.pages.find((p) => p.status === 'planned') ?? { status: 'planned' }),
        slug: 'zz-test-planned',
        title: 'ZZ Test Planned Feature',
        issues: [9999],
      },
    ],
  }
  return { default: mocked, ...mocked }
})

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  const { readFileSync: read } = await import('node:fs')
  const { join: j } = await import('node:path')
  const readFile = async (path: unknown, ...rest: unknown[]) => {
    const p = String(path)
    if (p.endsWith('/zz-test-planned.md')) return '# ZZ Test Planned Feature\n\nA mocked intro.\n'
    if (p.endsWith('/pages.json')) {
      const base = JSON.parse(read(p, 'utf8')) as Manifest
      return JSON.stringify({
        ...base,
        pages: [
          ...base.pages,
          {
            ...(base.pages.find((x) => x.status === 'planned') ?? { status: 'planned' }),
            slug: 'zz-test-planned',
            title: 'ZZ Test Planned Feature',
            issues: [9999],
          },
        ],
      })
    }
    return (actual.readFile as (...a: unknown[]) => unknown)(path, ...rest)
  }
  void j
  return { ...actual, readFile, default: { ...actual, readFile } }
})

describe('roadmap planned list', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it('getDocPage(roadmap) lists every planned title in pages.json', async () => {
    const planned = realManifest().pages.filter((p) => p.status === 'planned')
    expect(planned.length).toBeGreaterThan(0)
    const { getDocPage } = await import('./pages')

    const page = JSON.stringify(await getDocPage('roadmap'))

    for (const p of planned) expect(page).toContain(p.title.replace(/[\\|]/g, '\\$&'))
  })

  it('lists a planned page added to the manifest, in the page and in the search index', async () => {
    expect(withExtra(realManifest()).pages.length).toBeGreaterThan(1)
    const { getDocPage, buildDocSearchIndex } = await import('./pages')

    const page = JSON.stringify(await getDocPage('roadmap'))
    const index = (await buildDocSearchIndex()) as { slug: string }[]
    const roadmapEntry = JSON.stringify(index.filter((e) => e.slug === 'roadmap'))

    expect(page).toContain(EXTRA_TITLE)
    expect(roadmapEntry).toContain(EXTRA_TITLE)
  })
})
