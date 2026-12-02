import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const WEB = join(__dirname, '..', '..')
const read = (rel: string) => readFileSync(join(WEB, rel), 'utf8')

describe('listed selects: end_reason and end_actor everywhere, end_reason_text only on the student own-row read (AC 12c)', () => {
  it('quiz-report-session.ts selects end_reason and end_reason_text', () => {
    const s = read('lib/queries/quiz-report-session.ts')
    expect(s).toMatch(/end_reason\b/)
    expect(s).toContain('end_reason_text')
    expect(s).toMatch(/end_actor\b/)
  })

  it.each([
    'lib/queries/admin-report-session.ts',
    'app/app/admin/internal-exams/attempts-queries.ts',
    'app/app/admin/dashboard/queries.ts',
    'app/app/admin/dashboard/students/[id]/queries.ts',
  ])('%s selects end_reason and never end_reason_text, and selects end_actor too', (rel) => {
    const s = read(rel)
    expect(s).toMatch(/['`][^'`:]*\bend_reason\b[^'`:]*['`]/)
    expect(s).toMatch(/['`][^'`:]*\bend_actor\b[^'`:]*['`]/)
    expect(s).not.toContain('end_reason_text')
  })
})
