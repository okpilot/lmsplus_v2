// Tests for mutation-report.mjs. Run: node --test .github/scripts/mutation-report.test.mjs

import '../../.claude/hooks/git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildReport } from './mutation-report.mjs'

const CLI = fileURLToPath(new URL('./mutation-report.mjs', import.meta.url))
const OPTS = { runUrl: 'https://example.test/run/1', headSha: 'abc123', cap: 50 }

function mutant(status, line, over = {}) {
  return {
    id: String(Math.random()),
    mutatorName: 'ConditionalExpression',
    replacement: 'true',
    status,
    location: { start: { line, column: 1 }, end: { line, column: 5 } },
    ...over,
  }
}
const rep = (files) => ({
  files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, { mutants: v }])),
})

test('AC1: summary row has killed, survived, noCoverage, timeout and score', () => {
  const r = rep({
    'a.ts': [
      ...Array.from({ length: 6 }, () => mutant('Killed', 1)),
      ...Array.from({ length: 2 }, () => mutant('Timeout', 2)),
      ...Array.from({ length: 3 }, () => mutant('Survived', 3)),
      mutant('NoCoverage', 4),
    ],
  })
  const out = buildReport([{ label: 'web', report: r }], OPTS)
  const row = out.split('\n').find((l) => l.includes('web') && l.includes('66.67'))
  assert.ok(row, `no summary row with 66.67 in:\n${out}`)
  for (const n of ['6', '3', '1', '2']) assert.ok(row.includes(n))
})

test('AC1: CompileError, RuntimeError and Ignored are excluded from score; 0 valid is n/a', () => {
  const r = rep({
    'a.ts': [
      mutant('Killed', 1),
      mutant('CompileError', 2),
      mutant('RuntimeError', 3),
      mutant('Ignored', 4),
    ],
  })
  assert.ok(buildReport([{ label: 'web', report: r }], OPTS).includes('100.00'))
  const none = rep({ 'a.ts': [mutant('CompileError', 1), mutant('Ignored', 2)] })
  assert.ok(buildReport([{ label: 'db', report: none }], OPTS).includes('n/a'))
})

test('AC2: survivor row has label, path:line, mutator, status and replacement in a code element', () => {
  const r = rep({
    'app/auth/x.ts': [
      mutant('Survived', 42, { mutatorName: 'EqualityOperator', replacement: 'a !== b' }),
    ],
  })
  const out = buildReport([{ label: 'web', report: r }], OPTS)
  const row = out.split('\n').find((l) => l.includes('app/auth/x.ts:42'))
  assert.ok(row, out)
  for (const s of ['web', 'EqualityOperator', 'Survived', '<code>a &#33;&#61;&#61; b</code>'])
    assert.ok(row.includes(s), s)
})

test('AC2: NoCoverage mutants get a row', () => {
  const r = rep({ 'a.ts': [mutant('NoCoverage', 7)] })
  const out = buildReport([{ label: 'db', report: r }], OPTS)
  assert.ok(out.split('\n').some((l) => l.includes('a.ts:7') && l.includes('NoCoverage')))
})

const rowFor = (replacement, path = 'a.ts', line = 1) => {
  const r = rep({ [path]: [mutant('Survived', line, { replacement })] })
  const out = buildReport([{ label: 'web', report: r }], OPTS)
  const rows = out.split('\n').filter((l) => l.startsWith('|') && l.includes(`:${line}`))
  assert.equal(rows.length, 1, out)
  return { row: rows[0], cells: rows[0].split('|').slice(1, -1) }
}

test('H1: pipe and newline in replacement become an entity and a space in 5 cells', () => {
  const { row, cells } = rowFor('x | y\nline2')
  assert.ok(row.includes('<code>x &#124; y line2</code>'), row)
  assert.equal(cells.length, 5, row)
})

test('H2: replacement of two backticks renders as entities in a code element in 5 cells', () => {
  const { row, cells } = rowFor('``')
  assert.ok(row.includes('<code>&#96;&#96;</code>'), row)
  assert.equal(cells.length, 5, row)
})

test('H3: angle brackets and ampersands become entities', () => {
  const { row } = rowFor('a < b && c')
  assert.ok(row.includes('<code>a &#60; b &#38;&#38; c</code>'), row)
})

test('H4: backslash, plus and pipe become entities with no backslash escaping', () => {
  const { row } = rowFor('\\d+\\|')
  assert.ok(row.includes('<code>&#92;d&#43;&#92;&#124;</code>'), row)
})

test('H5: markdown punctuation is entity-encoded with no literal markup characters', () => {
  const { cells } = rowFor('*a* [b](c) @u #1')
  const cell = cells[4]
  assert.ok(cell.includes('&#42;a&#42; &#91;b&#93;&#40;c&#41; &#64;u &#35;1'), cell)
  const inner = cell.replace(/<\/?code>/g, '').replace(/&#\d+;/g, '')
  for (const ch of ['*', '[', '(', '@', '#']) assert.ok(!inner.includes(ch), ch)
})

test('H6: pipe in path becomes an entity, location ends with the line, 5 cells', () => {
  const { cells } = rowFor('true', 'app/x|y.ts', 3)
  assert.equal(cells.length, 5)
  assert.ok(cells[1].includes('&#124;'), cells[1])
  assert.ok(cells[1].trim().endsWith(':3'), cells[1])
})

test('H6b: punctuation in the mutator becomes an entity while dot and slash in the path stay', () => {
  const r = rep({ 'app/x.ts': [mutant('Survived', 5, { mutatorName: 'Foo-Bar*' })] })
  const out = buildReport([{ label: 'web', report: r }], OPTS)
  const row = out.split('\n').find((l) => l.includes(':5'))
  assert.ok(row?.includes('Foo&#45;Bar&#42;'), row)
  assert.ok(row?.includes('app/x.ts:5'), row)
})

test('H7: 200-char pipe-only replacements keep output at most 65000 chars at cap 200', () => {
  const r = rep({
    'a/very/long/path/name.ts': Array.from({ length: 500 }, (_, i) =>
      mutant('Survived', i + 1, { replacement: '|'.repeat(300) }),
    ),
  })
  const out = buildReport(
    [
      { label: 'web', report: r },
      { label: 'db', report: r },
    ],
    { ...OPTS, cap: 200 },
  )
  assert.ok(out.length <= 65000, String(out.length))
})

test('AC2: replacement over 200 chars is truncated with an ellipsis', () => {
  const r = rep({ 'a.ts': [mutant('Survived', 1, { replacement: 'q'.repeat(500) })] })
  const out = buildReport([{ label: 'web', report: r }], OPTS)
  assert.ok(out.includes('…'))
  assert.ok(!out.includes('q'.repeat(201)))
  assert.ok(out.includes('q'.repeat(200)))
})

test('AC3: Killed, Timeout, CompileError, RuntimeError and Ignored produce no row', () => {
  const r = rep({
    'a.ts': ['Killed', 'Timeout', 'CompileError', 'RuntimeError', 'Ignored'].map((s, i) =>
      mutant(s, i + 10),
    ),
  })
  const out = buildReport([{ label: 'web', report: r }], OPTS)
  assert.ok(!/a\.ts:1\d/.test(out))
})

test('AC4: rows over cap are cut to cap and followed by an "N more" line', () => {
  const r = rep({ 'a.ts': Array.from({ length: 10 }, (_, i) => mutant('Survived', i + 1)) })
  const out = buildReport([{ label: 'web', report: r }], { ...OPTS, cap: 4 })
  assert.equal(out.split('\n').filter((l) => /a\.ts:\d+/.test(l)).length, 4)
  assert.ok(out.includes('6 more — see the run artifacts.'))
})

test('AC5: body starts with the marker, then head line, and contains the run URL', () => {
  const out = buildReport([{ label: 'web', report: rep({ 'a.ts': [] }) }], OPTS)
  const lines = out.split('\n')
  assert.equal(lines[0], '<!-- mutation-report -->')
  assert.ok(lines.slice(1, 4).includes('head: abc123'))
  assert.ok(out.includes(OPTS.runUrl))
})

test('AC6: zero rows gives "No surviving mutants." and no table', () => {
  const r = rep({ 'a.ts': [mutant('Killed', 1)] })
  const out = buildReport([{ label: 'web', report: r }], OPTS)
  assert.ok(out.includes('No surviving mutants.'))
  assert.ok(!out.includes('Mutator'), 'no survivor table header')
})

test('AC7: null report and report without files give a "no report" summary row', () => {
  for (const report of [null, {}]) {
    const out = buildReport([{ label: 'db', report }], OPTS)
    assert.ok(out.split('\n').some((l) => l.includes('db') && l.includes('no report')))
  }
})

test('AC7: CLI with a missing or unparseable file exits 0 with a "no report" row', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mut-'))
  const bad = join(dir, 'bad.json')
  writeFileSync(bad, '{not json')
  const res = spawnSync(
    'node',
    [
      CLI,
      '--run-url',
      'https://x.test/1',
      '--head-sha',
      'sha1',
      `web=${join(dir, 'missing.json')}`,
      `db=${bad}`,
    ],
    { encoding: 'utf8' },
  )
  assert.equal(res.status, 0, res.stderr)
  assert.equal(res.stdout.split('\n').filter((l) => l.includes('no report')).length, 2)
  assert.ok(res.stdout.includes('head: sha1'))
})

test('AC8: output is at most 65000 chars at cap 200 with max-length replacements', () => {
  const r = rep({
    'a/very/long/path/name.ts': Array.from({ length: 500 }, (_, i) =>
      mutant('Survived', i + 1, { replacement: '|`\n'.repeat(300) }),
    ),
  })
  const out = buildReport(
    [
      { label: 'web', report: r },
      { label: 'db', report: r },
    ],
    { ...OPTS, cap: 200 },
  )
  assert.ok(out.length <= 65000, String(out.length))
})

test('AC9: rows sorted by label, path, line, mutator; same input gives identical output', () => {
  const r = rep({
    'b.ts': [mutant('Survived', 2), mutant('Survived', 1)],
    'a.ts': [
      mutant('Survived', 9, { mutatorName: 'Zeta' }),
      mutant('Survived', 9, { mutatorName: 'Alpha' }),
    ],
  })
  const entries = [
    { label: 'web', report: r },
    { label: 'db', report: r },
  ]
  const out = buildReport(entries, OPTS)
  const rows = out.split('\n').filter((l) => /[ab]\.ts:\d/.test(l))
  const key = (l) => {
    const m = l.match(/(db|web)\b.*?([ab]\.ts):(\d+)/)
    return `${m[1]}|${m[2]}|${m[3].padStart(5, '0')}`
  }
  const keys = rows.map(key)
  assert.deepEqual(keys, [...keys].sort())
  assert.ok(rows.findIndex((l) => l.includes('Alpha')) < rows.findIndex((l) => l.includes('Zeta')))
  assert.equal(buildReport([...entries].reverse(), OPTS), out)
})

test('AC10: missing headSha gives "head: unknown"', () => {
  const out = buildReport([{ label: 'web', report: null }], { runUrl: 'u', cap: 10 })
  assert.ok(out.split('\n').includes('head: unknown'))
})

const statusRow = (out, label) => out.split('\n').find((l) => l.includes(label) && l.includes('|'))

test('S1: status none gives a "nothing to mutate" row', () => {
  const out = buildReport([{ label: 'db', report: null, status: 'none' }], OPTS)
  assert.ok(statusRow(out, 'db')?.includes('nothing to mutate'), out)
  assert.ok(!out.includes('no report'))
})

test('S2: status failed gives "failed or timed out" even when a report exists', () => {
  const r = rep({ 'a.ts': [mutant('Killed', 1)] })
  const out = buildReport([{ label: 'web', report: r, status: 'failed' }], OPTS)
  assert.ok(statusRow(out, 'web')?.includes('failed or timed out'), out)
})

test('S3: status ran or absent with no report gives "no report"', () => {
  for (const status of ['ran', undefined]) {
    const out = buildReport([{ label: 'db', report: {}, status }], OPTS)
    assert.ok(statusRow(out, 'db')?.includes('no report'), String(status))
  }
})

test('S4: absent status with a valid report gives the normal counts row', () => {
  const r = rep({ 'a.ts': [mutant('Killed', 1), mutant('Survived', 2)] })
  const out = buildReport([{ label: 'web', report: r }], OPTS)
  const row = statusRow(out, 'web')
  assert.ok(row?.includes('50.00'), out)
  assert.ok(!out.includes('failed or timed out') && !out.includes('nothing to mutate'))
})

test('S5: CLI reads status.txt beside each JSON; unknown value is treated as absent', () => {
  const mk = (name, status, json) => {
    const d = mkdtempSync(join(tmpdir(), 'mut-'))
    if (status !== null) writeFileSync(join(d, 'status.txt'), status)
    const f = join(d, 'mutation.json')
    if (json) writeFileSync(f, JSON.stringify(json))
    return `${name}=${f}`
  }
  const valid = rep({ 'a.ts': [mutant('Killed', 1)] })
  const res = spawnSync(
    'node',
    [
      CLI,
      '--run-url',
      'https://x.test/1',
      '--head-sha',
      'sha1',
      mk('none1', 'none\n', null),
      mk('fail1', 'failed\n', valid),
      mk('bogus1', 'bogus\n', null),
    ],
    { encoding: 'utf8' },
  )
  assert.equal(res.status, 0, res.stderr)
  const line = (l) => res.stdout.split('\n').find((x) => x.includes(l) && x.includes('|'))
  assert.ok(line('none1')?.includes('nothing to mutate'), res.stdout)
  assert.ok(line('fail1')?.includes('failed or timed out'), res.stdout)
  assert.ok(line('bogus1')?.includes('no report'), res.stdout)
})
