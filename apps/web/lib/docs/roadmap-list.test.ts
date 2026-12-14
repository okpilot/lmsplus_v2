import { describe, expect, it } from 'vitest'
import { expandDocDirectives, renderPlannedTable } from './roadmap-list'

const ISSUES = 'https://github.com/okpilot/lmsplus_v2/issues'
const DIRECTIVE = '<!-- planned-pages -->'

describe('renderPlannedTable', () => {
  it('renders a Feature/Issue table with the title linked to its docs page', () => {
    const table = renderPlannedTable([{ title: 'Flight log', slug: 'flight-log', issues: [12] }])
    const lines = table.trim().split('\n')

    expect(lines[0]?.trim()).toBe('| Feature | Issue |')
    expect(lines[1]).toMatch(/^\|[\s:-]+\|[\s:-]+\|$/)
    expect(lines[2]).toContain('[Flight log](/app/docs/flight-log)')
    expect(lines[2]).toContain(`[#12](${ISSUES}/12)`)
    expect(lines).toHaveLength(3)
  })

  it('joins several issues with a comma and a space', () => {
    const table = renderPlannedTable([
      { title: 'Flight log', slug: 'flight-log', issues: [12, 13] },
    ])

    expect(table).toContain(`[#12](${ISSUES}/12), [#13](${ISSUES}/13)`)
  })

  it('escapes a pipe in a title', () => {
    const table = renderPlannedTable([{ title: 'A | B', slug: 'a-b', issues: [1] }])

    expect(table).toContain('A \\| B')
    expect(table).not.toMatch(/\[A \| B\]/)
  })

  it('escapes a backslash before a pipe so the pipe stays inside the cell', () => {
    const lines = renderPlannedTable([{ title: 'A\\|B', slug: 's', issues: [] }]).split('\n')

    expect(lines[2]).toBe('| [A\\\\\\|B](/app/docs/s) |  |')
  })

  it('escapes a trailing backslash so it cannot swallow the closing bracket', () => {
    const lines = renderPlannedTable([{ title: 'C\\', slug: 's', issues: [] }]).split('\n')

    expect(lines[2]).toBe('| [C\\\\](/app/docs/s) |  |')
  })

  it('says no feature is planned for zero rows', () => {
    expect(renderPlannedTable([]).trim()).toBe('No feature is planned.')
  })
})

describe('expandDocDirectives', () => {
  const rows = [{ title: 'Flight log', slug: 'flight-log', issues: [12] }]

  it('replaces the directive line exactly once and keeps the other text', () => {
    const out = expandDocDirectives(`Intro line.\n\n${DIRECTIVE}\n\nOutro line.\n`, rows)

    expect(out).toContain('Intro line.')
    expect(out).toContain('Outro line.')
    expect(out).not.toContain(DIRECTIVE)
    expect(out.split('| Feature | Issue |')).toHaveLength(2)
    expect(out).toContain('[Flight log](/app/docs/flight-log)')
  })

  it('leaves markdown without the directive unchanged', () => {
    const md = 'No directive here.\n'

    expect(expandDocDirectives(md, rows)).toBe(md)
  })
})
