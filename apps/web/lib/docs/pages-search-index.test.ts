import { describe, expect, it, vi } from 'vitest'
import { buildDocSearchIndex } from './pages'

vi.mock('node:fs/promises', () => {
  const readFile = vi.fn(
    async () => '# T\n\nOpen **Docs** and see [the plan](https://x/issues/1).\n\n## S\n\nBody.',
  )
  return { readFile, default: { readFile } }
})

describe('buildDocSearchIndex', () => {
  it('stores each summary as plain text without Markdown markup', async () => {
    const index = await buildDocSearchIndex()

    expect(index.length).toBeGreaterThan(0)
    expect(index.map((entry) => entry.summary)).toEqual(
      index.map(() => 'Open Docs and see the plan.'),
    )
  })
})
