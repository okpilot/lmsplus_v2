import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const dir = resolve(__dirname, '../../../supabase/migrations')
const file = readdirSync(dir).find((f) => f.startsWith('20261203000300_'))
const sql = file ? readFileSync(resolve(dir, file), 'utf8') : ''

/** Statement block of one function: from its CREATE to the next CREATE/REVOKE/GRANT/end. */
function body(name: string): string {
  const start = sql.search(new RegExp(`CREATE\\s+(OR\\s+REPLACE\\s+)?FUNCTION\\s+${name}\\b`, 'i'))
  if (start < 0) return ''
  const rest = sql.slice(start + 10)
  const end = rest.search(/\n\s*CREATE\s+(OR\s+REPLACE\s+)?FUNCTION\b/i)
  return end < 0 ? sql.slice(start) : sql.slice(start, start + 10 + end)
}

const PUBLIC_RPCS = [
  'get_invigilation_report_session',
  'list_invigilation_report_answers',
  'list_invigilation_report_questions',
  'get_invigilation_report_answer_keys',
] as const

describe('#1924 migration 20261203000300 (B3, B4, B10)', () => {
  it('exists as the 20261203000300 migration', () => {
    expect(file, 'migration 20261203000300_*.sql').toBeDefined()
  })

  it('defines the private guard with every output column aliased against invigilated_attempt', () => {
    const g = body('private\\.invigilation_report_guard')
    expect(g).not.toBe('')
    expect(g).toMatch(/private\.invigilated_attempt\s*\(/)
    expect(g).toMatch(/\bia\.sitting_id\b/)
    expect(g).toMatch(/\bia\.student_id\b/)
    expect(g).toMatch(/private\.sitting_staff_guard\s*\(/)
  })

  it('raises the same sitting_not_found token on an unended or deleted session', () => {
    const g = body('private\\.invigilation_report_guard')
    expect(g).toMatch(/ended_at\s+IS\s+NOT\s+NULL/i)
    expect(g).toMatch(/deleted_at\s+IS\s+NULL/i)
    expect(g).toMatch(/sitting_not_found/)
    expect(g).toMatch(/invalid_input/)
  })

  it('revokes EXECUTE on the guard from PUBLIC, anon and authenticated', () => {
    expect(sql).toMatch(
      /REVOKE\s+(ALL|EXECUTE)\s+ON\s+FUNCTION\s+private\.invigilation_report_guard[^;]*PUBLIC[^;]*anon[^;]*authenticated/is,
    )
  })

  it.each(PUBLIC_RPCS)('%s is SECURITY DEFINER with search_path = public, pg_temp', (name) => {
    const b = body(`public\\.${name}`)
    expect(b, `${name} defined`).not.toBe('')
    expect(b).toMatch(/SECURITY\s+DEFINER/i)
    expect(b).toMatch(/SET\s+search_path\s*=\s*public,\s*pg_temp/i)
  })

  it.each(PUBLIC_RPCS)('%s goes through the shared guard', (name) => {
    expect(body(`public\\.${name}`)).toMatch(/private\.invigilation_report_guard\s*\(/)
  })

  it.each(PUBLIC_RPCS)('%s revokes from PUBLIC, anon and grants to authenticated', (name) => {
    expect(sql).toMatch(
      new RegExp(`REVOKE[^;]*ON\\s+FUNCTION\\s+public\\.${name}[^;]*PUBLIC[^;]*anon`, 'is'),
    )
    expect(sql).toMatch(
      new RegExp(
        `GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+public\\.${name}[^;]*TO\\s+authenticated`,
        'is',
      ),
    )
  })

  it('does not return correct_option_id from list_invigilation_report_questions', () => {
    const b = body('public\\.list_invigilation_report_questions')
    const returns = b.slice(0, b.search(/\bAS\s+\$/i))
    expect(returns).not.toMatch(/correct_option_id/)
    expect(b).toMatch(/cardinality\s*\(\s*p_question_ids\s*\)/i)
    expect(b).toMatch(/500/)
  })

  it('answer keys keep their own p_session_id-scoped ended_at filter', () => {
    const b = body('public\\.get_invigilation_report_answer_keys')
    expect(b).toMatch(/ended_at\s+IS\s+NOT\s+NULL/i)
    expect(b).toMatch(/deleted_at\s+IS\s+NULL/i)
  })

  it('answer keys body has no voided filter', () => {
    expect(body('public\\.get_invigilation_report_answer_keys')).not.toMatch(/voided_at/i)
  })

  it('answers body does not null is_correct on voided_at', () => {
    const b = body('public\\.list_invigilation_report_answers')
    expect(b).not.toMatch(/CASE\s+WHEN[^;]*voided_at/is)
  })

  it('session body keeps the score CASE on voided_at', () => {
    expect(body('public\\.get_invigilation_report_session')).toMatch(
      /CASE\s+WHEN[^;]*voided_at\s+IS\s+NULL/is,
    )
  })

  it('leaves the admin report RPCs untouched', () => {
    expect(sql).not.toBe('')
    expect(sql).not.toMatch(/FUNCTION\s+public\.get_admin_report_/i)
  })
})
