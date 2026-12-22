// Run: node --test .claude/hooks/run-mutations.diag.test.mjs
//
// TAP YAML diagnostics of a failing leaf: captured by `parseTap`, printed by `formatGradeResult`
// under `also went red:` (#1985).

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import * as harness from './run-mutations.mjs'

const { compareResult, parseTap } = harness

const block = (indent, lines) => [
  `${indent}  ---`,
  `${indent}  duration_ms: 0.5`,
  `${indent}  location: 'x.test.mjs:1:1'`,
  ...lines.map((l) => `${indent}  ${l}`),
  `${indent}  ...`,
]

// GROUP: diag-capture-dropped, diag-block-skip-dropped, diag-noise-filter-dropped
test('parseTap returns the YAML diagnostic lines of a failing leaf and none for a passing test', () => {
  const tap = parseTap(
    [
      'TAP version 13',
      'ok 1 - stays green',
      'not ok 2 - goes red',
      ...block('', ["error: 'boom'", "code: 'ERR_X'"]),
      '1..2',
    ].join('\n'),
  )
  assert.deepEqual(tap.failed, ['goes red'])
  assert.deepEqual(tap.diagByName.get('goes red'), ["error: 'boom'", "code: 'ERR_X'"])
  assert.equal(tap.diagByName.has('stays green'), false)
})

// GROUP: diag-capture-dropped, diag-block-skip-dropped, diag-noise-filter-dropped
test('parseTap attributes a nested failure diagnostic to the leaf, not to the aggregate parent', () => {
  const tap = parseTap(
    [
      'TAP version 13',
      '    not ok 1 - inner fails',
      ...block('    ', ["error: 'leaf cause'"]),
      '    1..1',
      'not ok 1 - outer group',
      ...block('', ["error: 'parent propagated'"]),
      '1..1',
    ].join('\n'),
  )
  assert.deepEqual(tap.failed, ['inner fails'])
  assert.deepEqual(tap.diagByName.get('inner fails'), ["error: 'leaf cause'"])
  assert.equal(tap.diagByName.has('outer group'), false)
})

// GROUP: diag-capture-dropped, diag-block-skip-dropped, diag-noise-filter-dropped
test('parseTap keeps both diagnostic blocks of duplicate leaf names, separated by a -- line', () => {
  const tap = parseTap(
    [
      'TAP version 13',
      'not ok 1 - same name',
      ...block('', ["error: 'first'"]),
      'not ok 2 - same name',
      ...block('', ["error: 'second'"]),
      '1..2',
    ].join('\n'),
  )
  assert.deepEqual(tap.diagByName.get('same name'), ["error: 'first'", '--', "error: 'second'"])
})

// GROUP: diag-block-skip-dropped
test('parseTap treats a `not ok` line inside a YAML error body as text, not as a test point', () => {
  const tap = parseTap(
    [
      'TAP version 13',
      'not ok 1 - real failure',
      '  ---',
      '  error: |-',
      '    not ok 9 - x',
      '  ...',
      '1..1',
    ].join('\n'),
  )
  assert.deepEqual(tap.failed, ['real failure'])
  assert.equal(tap.points.length, 1)
})

const grade = (tapLines, expectRed) => {
  const tap = parseTap(tapLines.join('\n'))
  const cmp = compareResult(expectRed, tap.failed)
  const res = { ...cmp, failed: tap.failed, diagByName: tap.diagByName }
  assert.equal(typeof harness.formatGradeResult, 'function', 'formatGradeResult is exported')
  return harness.formatGradeResult({ id: 'm1', expectRed }, res)
}

// GROUP: diag-capture-dropped, diag-print-dropped, diag-block-skip-dropped
test('the MISMATCH report prints the diagnostic lines of an unexpected red', () => {
  const out = grade(
    [
      'TAP version 13',
      'not ok 1 - wanted',
      ...block('', ["error: 'a'"]),
      'not ok 2 - surprise',
      ...block('', ["error: 'kaboom cause'"]),
      '1..2',
    ],
    ['wanted'],
  )
  assert.match(out.lines.join('\n'), /also went red: surprise/)
  assert.ok(out.lines.includes('    surprise:'))
  assert.ok(out.lines.includes("      error: 'kaboom cause'"))
})

// GROUP: diag-capture-dropped, diag-print-dropped, diag-block-skip-dropped, diag-noise-filter-dropped, diag-cap-dropped, diag-cap-tail-dropped
test('the MISMATCH report truncates a diagnostic at 20 lines with a (N more lines) tail', () => {
  const many = Array.from({ length: 25 }, (_, i) => `line${i}: v`)
  const out = grade(
    ['TAP version 13', 'not ok 1 - wanted', 'not ok 2 - surprise', ...block('', many), '1..2'],
    ['wanted'],
  )
  assert.ok(out.lines.includes('      line19: v'))
  assert.equal(out.lines.includes('      line20: v'), false)
  assert.ok(out.lines.includes('      … (5 more lines)'))
})

// GROUP: diag-end-any-indent, diag-capture-dropped, diag-block-skip-dropped, diag-noise-filter-dropped
test('parseTap ends a diagnostic block only at the `...` of the block indent, not at a deeper one', () => {
  const tap = parseTap(
    [
      'TAP version 13',
      'not ok 1 - real',
      '  ---',
      '  duration_ms: 0.5',
      '  error: |-',
      '    first',
      '      ...',
      '    not ok 9 - phantom',
      '    expected: 1',
      '  ...',
      '1..1',
    ].join('\n'),
  )
  assert.deepEqual(tap.failed, ['real'])
  assert.deepEqual(tap.diagByName.get('real'), [
    'error: |-',
    '  first',
    '    ...',
    '  not ok 9 - phantom',
    '  expected: 1',
  ])
})

// GROUP: scrub-dropped, diag-capture-dropped, diag-block-skip-dropped, diag-noise-filter-dropped
test('parseTap replaces the mutation and baseline scratch-root paths in a diagnostic with <scratch>', () => {
  const diagOf = (path) =>
    parseTap(
      [
        'TAP version 13',
        'not ok 1 - real',
        ...block('', [`error: 'cannot open ${path}/target.mjs in ${path}'`]),
        '1..1',
      ].join('\n'),
    ).diagByName.get('real')
  const a = diagOf('/tmp/run-mutations-aB3xYz')
  const b = diagOf('/tmp/run-mutations-Qw9LmN')
  assert.deepEqual(a, b)
  assert.deepEqual(a, ["error: 'cannot open <scratch>/target.mjs in <scratch>'"])
  const c = diagOf('/media/sasha/T7/tmp/run-mutations-baseline-k2J8pQ')
  const d = diagOf('/var/folders/x/run-mutations-baseline-Zz00aa')
  assert.deepEqual(c, d)
  assert.deepEqual(c, ["error: 'cannot open <scratch>/target.mjs in <scratch>'"])
})

// GROUP: diag-capture-dropped, diag-block-skip-dropped, diag-noise-filter-dropped, diag-directive-skip-dropped
test('parseTap leaves a TODO point out of the diagnostics of a same-named real failure', () => {
  const tap = parseTap(
    [
      'TAP version 13',
      'not ok 1 - same name # TODO later',
      ...block('', ["error: 'expected failure'"]),
      'not ok 2 - same name',
      ...block('', ["error: 'real failure'"]),
      '1..2',
    ].join('\n'),
  )
  assert.deepEqual(tap.failed, ['same name'])
  assert.deepEqual(tap.diagByName.get('same name'), ["error: 'real failure'"])
})

// GROUP: diag-capture-dropped, diag-block-skip-dropped, diag-noise-filter-dropped
test('parseTap adds no -- separator after a duplicate-named block that carries no diagnostic', () => {
  const tap = parseTap(
    [
      'TAP version 13',
      'not ok 1 - same name',
      'not ok 2 - same name',
      ...block('', ["error: 'second'"]),
      '1..2',
    ].join('\n'),
  )
  assert.deepEqual(tap.diagByName.get('same name'), ["error: 'second'"])
})

const diagOfLine = (line) =>
  parseTap(
    ['TAP version 13', 'not ok 1 - real', ...block('', [`error: '${line}'`]), '1..1'].join('\n'),
  ).diagByName.get('real')[0]

// GROUP: scrub-regex-reverted, diag-capture-dropped, scrub-dropped, diag-block-skip-dropped, diag-noise-filter-dropped
test('parseTap keeps the character before a scratch path and the file:// prefix, replacing only the path', () => {
  assert.equal(
    diagOfLine('at f (/tmp/run-mutations-aB3xYz/x.mjs:1:2)'),
    "error: 'at f (<scratch>/x.mjs:1:2)'",
  )
  assert.equal(
    diagOfLine('at file:///tmp/run-mutations-aB3xYz/x.mjs:1:2'),
    "error: 'at file://<scratch>/x.mjs:1:2'",
  )
  assert.equal(
    diagOfLine('at /private/var/folders/ab/T/run-mutations-aB3xYz/x.mjs:1:2'),
    "error: 'at <scratch>/x.mjs:1:2'",
  )
})

// GROUP: scrub-regex-reverted, diag-capture-dropped, diag-block-skip-dropped, diag-noise-filter-dropped
test('parseTap leaves a non-scratch run-mutations-* file path unchanged', () => {
  const path = '.claude/hooks/run-mutations-helper.mjs'
  assert.equal(diagOfLine(`at ${path}:3:4`), `error: 'at ${path}:3:4'`)
})

// GROUP: separator-on-empty, diag-capture-dropped, diag-block-skip-dropped, diag-noise-filter-dropped
test('parseTap adds no -- separator when the later duplicate-named point has no diagnostic', () => {
  const tap = parseTap(
    [
      'TAP version 13',
      'not ok 1 - same name',
      ...block('', ["error: 'first'"]),
      'not ok 2 - same name',
      '1..2',
    ].join('\n'),
  )
  assert.deepEqual(tap.diagByName.get('same name'), ["error: 'first'"])
})

// GROUP: scrub-regex-reverted, scrub-dropped, invert-failed-filter, diag-capture-dropped, diag-block-skip-dropped, diag-noise-filter-dropped
test('parseTap replaces a scratch path ended by punctuation, and keeps a sentence-final dot', () => {
  const root = '/tmp/run-mutations-aB3xYz'
  for (const end of [',', ']', ';', '>', '`']) {
    assert.equal(
      diagOfLine(`a ${root}${end} b`),
      `error: 'a <scratch>${end} b'`,
      `terminator ${JSON.stringify(end)}`,
    )
  }
  assert.equal(diagOfLine(`failed in ${root}.`), "error: 'failed in <scratch>.'")
})
