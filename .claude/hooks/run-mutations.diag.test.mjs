// Run: node --test .claude/hooks/run-mutations.diag.test.mjs
//
// TAP YAML diagnostics of a failing leaf: captured by `parseTap`, printed by `formatGradeResult`
// under `also went red:` (#1985).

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

// GROUP: diag-capture-dropped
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

// GROUP: diag-capture-dropped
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

// GROUP: diag-capture-dropped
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

// GROUP: diag-capture-dropped, diag-print-dropped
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

// GROUP: diag-capture-dropped, diag-print-dropped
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
