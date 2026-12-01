import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// #1778 3.16f-2: TS reads of student responses go through counted_student_responses.
// The GDPR export is the only direct reader of the table.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const GDPR = 'lib/gdpr/collect-user-data-queries.ts'

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : walk(full)
    return /\.tsx?$/.test(e.name) && !/\.(test|spec)\.tsx?$/.test(e.name) ? [full] : []
  })
}

const FILES = ['app', 'lib', 'components']
  .flatMap((d) => walk(path.join(ROOT, d)))
  .map((f) => ({
    rel: path.relative(ROOT, f).split(path.sep).join('/'),
    src: readFileSync(f, 'utf8'),
  }))

function sites(table: string): string[] {
  const re = new RegExp(`\\.from\\(\\s*['"\`]${table}['"\`]\\s*\\)`)
  return FILES.filter((f) => re.test(f.src))
    .map((f) => f.rel)
    .sort()
}

describe('counted_student_responses sites', () => {
  it('only the GDPR export reads student_responses directly', () => {
    expect(sites('student_responses')).toEqual([GDPR])
  })

  it('only the GDPR export reads fsrs_cards directly', () => {
    expect(sites('fsrs_cards')).toEqual([GDPR])
  })

  it('quiz_session_answers readers are the per-session set', () => {
    const names = sites('quiz_session_answers')
      .map((r) => path.posix.basename(r))
      .sort()
    expect(names).toEqual(
      [
        'admin-report-helpers.ts',
        'answered-item-counts.ts',
        'collect-user-data-queries.ts',
        'quiz-report-questions-fetch.ts',
        'quiz-report-session.ts',
      ].sort(),
    )
  })

  it('dashboard-stats and question-stats read counted_student_responses', () => {
    const counted = sites('counted_student_responses').map((r) => path.posix.basename(r))
    expect(counted).toContain('dashboard-stats.ts')
    expect(counted).toContain('question-stats.ts')
  })
})
