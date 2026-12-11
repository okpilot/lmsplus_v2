import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const DOCS_DIR = join(__dirname, '..', '..', 'content', 'docs')

function read(name: string): string {
  try {
    return readFileSync(join(DOCS_DIR, name), 'utf8')
  } catch {
    return ''
  }
}

describe('docs content facts', () => {
  // supabase/migrations/20261027000100_courses_and_enrolments.sql:23-25
  it('overview intro names the three courses', () => {
    const intro = read('overview.md').split('\n')[2] ?? ''

    expect(intro).toMatch(/PPL\(A\)/)
    expect(intro).toMatch(/VFR RT/)
    expect(intro).toMatch(/ATPL\(A\)/)
  })

  // internal-exam/_components/available-tab.tsx:35
  it('internal-exam says the administrator gives the code', () => {
    expect(read('internal-exam.md')).toMatch(/administrator/)
  })

  // nav-items.ts:62
  it('roles says VFR RT shows only for enrolled students', () => {
    expect(read('roles.md')).toMatch(/enrolled in the VFR RT course/)
  })

  // CONTROL: guard check 1 already enforces this
  it('every .md has a manifest page and every manifest page has an .md', () => {
    const manifest = JSON.parse(read('pages.json') || '{"pages":[]}') as {
      pages: { slug: string }[]
    }
    const slugs = manifest.pages.map((p) => p.slug).sort()
    const files = (existsSync(DOCS_DIR) ? readdirSync(DOCS_DIR) : [])
      .filter((f) => f.endsWith('.md'))
      .map((f) => f.replace(/\.md$/, ''))
      .sort()

    expect(slugs.length).toBeGreaterThan(0)
    expect(files).toEqual(slugs)
  })
})
