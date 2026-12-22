// Run: node --test .claude/hooks/check-function-transitions.test.mjs
//
// R-MIG-03: two public functions that share a name are a recorded signature transition.
// Pure rule driven through the CLI with a rows file (FUNCTION_TRANSITIONS_ROWS) and a list file
// (FUNCTION_TRANSITIONS_LIST); the live-DB query is not covered here.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { assertUsable } from './spawn.testkit.mjs'

const GUARD = join(dirname(fileURLToPath(import.meta.url)), 'check-function-transitions.mjs')

const OLD = 'p_a uuid, p_b text'
const NEW = 'p_a uuid, p_b text, p_c uuid'
const PAIR = [
  { name: 'save_thing', args: OLD },
  { name: 'save_thing', args: NEW },
]
const ENTRY = { name: 'save_thing', old: OLD, new: NEW, dropRelease: 'v1.4.0' }

function run({ rows, list = { transitions: [] }, rawList, env = {} }) {
  const dir = mkdtempSync(join(tmpdir(), 'fn-trans-'))
  try {
    const rowsFile = join(dir, 'rows.json')
    const listFile = join(dir, 'list.json')
    if (rows !== undefined) writeFileSync(rowsFile, JSON.stringify(rows))
    writeFileSync(listFile, rawList ?? JSON.stringify(list))
    const emptyBin = join(dir, 'bin')
    return spawnGuard(
      {
        PATH: emptyBin,
        ...(rows === undefined ? {} : { FUNCTION_TRANSITIONS_ROWS: rowsFile }),
        FUNCTION_TRANSITIONS_LIST: listFile,
        ...env,
      },
      dir,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function spawnGuard(env, cwd) {
  const r = spawnSync(process.execPath, [GUARD], { env, cwd, encoding: 'utf8', timeout: 30000 })
  assertUsable('check-function-transitions', r, 30000)
  return r
}

function assertFinding(res, ...needles) {
  assert.equal(res.status, 1, res.stderr)
  assert.match(res.stderr, /R-MIG-03/)
  for (const n of needles) assert.ok(res.stderr.includes(n), `${n}\n${res.stderr}`)
}

// GROUP: check-function-transitions-always-passes, unlisted-threshold-raised
test('fails two same-name public functions with no recorded transition, naming both signatures', () => {
  assertFinding(run({ rows: PAIR }), 'save_thing', OLD, NEW)
})

// GROUP: check-function-transitions-always-blocks
test('passes a same-name pair recorded as a transition', () => {
  const res = run({ rows: PAIR, list: { transitions: [ENTRY] } })
  assert.equal(res.status, 0, res.stderr)
})

for (const dropRelease of [undefined, '1.4', 'TBD-owner']) {
  // GROUP: check-function-transitions-always-passes, drop-release-check-dropped
  test(`fails a transition whose dropRelease is ${JSON.stringify(dropRelease)}`, () => {
    const entry = { ...ENTRY, dropRelease }
    assertFinding(run({ rows: PAIR, list: { transitions: [entry] } }), 'save_thing', 'dropRelease')
  })
}

// GROUP: check-function-transitions-always-passes, drop-release-check-dropped, release-patch-not-required
test('fails a transition whose dropRelease is "v1.4"', () => {
  const entry = { ...ENTRY, dropRelease: 'v1.4' }
  assertFinding(run({ rows: PAIR, list: { transitions: [entry] } }), 'save_thing', 'dropRelease')
})

// GROUP: check-function-transitions-always-passes, stale-check-dropped
test('fails a stale transition whose old signature is no longer live', () => {
  const rows = [{ name: 'save_thing', args: NEW }]
  assertFinding(run({ rows, list: { transitions: [ENTRY] } }), 'save_thing', OLD)
})

// GROUP: check-function-transitions-always-passes, new-liveness-ignored
test('fails a transition whose new signature is not live', () => {
  const rows = [
    { name: 'save_thing', args: OLD },
    { name: 'save_thing', args: 'p_z integer' },
  ]
  assertFinding(run({ rows, list: { transitions: [ENTRY] } }), 'save_thing', NEW)
})

// GROUP: check-function-transitions-always-passes, unlisted-threshold-raised
test('fails three signatures when only one old signature is listed', () => {
  const rows = [...PAIR, { name: 'save_thing', args: 'p_z integer' }]
  assertFinding(run({ rows, list: { transitions: [ENTRY] } }), 'save_thing', 'p_z integer')
})

// GROUP: check-function-transitions-always-passes, same-signature-allowed
test('fails a transition whose old and new signatures are the same', () => {
  const rows = [
    { name: 'save_thing', args: 'a int' },
    { name: 'save_thing', args: 'b text' },
  ]
  const entry = { ...ENTRY, old: 'a int', new: 'a int' }
  assertFinding(run({ rows, list: { transitions: [entry] } }), 'save_thing', 'a int')
})

// GROUP: check-function-transitions-always-passes, cycle-allowed
test('fails two transitions that point at each other', () => {
  const rows = [
    { name: 'save_thing', args: 'a int' },
    { name: 'save_thing', args: 'b text' },
  ]
  const list = {
    transitions: [
      { ...ENTRY, old: 'a int', new: 'b text' },
      { ...ENTRY, old: 'b text', new: 'a int' },
    ],
  }
  assertFinding(run({ rows, list }), 'save_thing', 'surviving')
})

// Round 2: a cycle can hide a third live signature that no entry mentions.
// GROUP: check-function-transitions-always-passes, chain-walk-skipped
test('fails a cycle that leaves a third signature unrecorded', () => {
  const rows = ['a int', 'b text', 'c uuid'].map((args) => ({ name: 'save_thing', args }))
  const list = {
    transitions: [
      { ...ENTRY, old: 'a int', new: 'b text' },
      { ...ENTRY, old: 'b text', new: 'a int' },
    ],
  }
  assertFinding(run({ rows, list }), 'save_thing')
})

// GROUP: check-function-transitions-always-passes, duplicate-old-allowed
test('fails two transitions that replace the same old signature', () => {
  const rows = ['a int', 'b text', 'c uuid'].map((args) => ({ name: 'save_thing', args }))
  const list = {
    transitions: [
      { ...ENTRY, old: 'a int', new: 'b text' },
      { ...ENTRY, old: 'a int', new: 'c uuid' },
      { ...ENTRY, old: 'b text', new: 'c uuid' },
    ],
  }
  assertFinding(run({ rows, list }), 'save_thing', 'replaced twice')
})

for (const field of ['name', 'old', 'new']) {
  // GROUP: could-not-run-exits-zero, non-string-field-accepted
  test(`exits 2 when a transition entry has a non-string ${field}`, () => {
    const entry = { ...ENTRY, [field]: 1 }
    const res = run({ rows: PAIR, list: { transitions: [entry] } })
    assert.equal(res.status, 2, res.stderr)
  })
}

// GROUP: check-function-transitions-always-blocks
test('passes three signatures when both old signatures are listed', () => {
  const third = 'p_z integer'
  const rows = [...PAIR, { name: 'save_thing', args: third }]
  const second = { ...ENTRY, old: NEW, new: third }
  const res = run({ rows, list: { transitions: [ENTRY, second] } })
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-function-transitions-always-blocks
test('ignores names with a single signature', () => {
  const rows = [
    { name: 'a_fn', args: '' },
    { name: 'b_fn', args: 'x uuid' },
  ]
  const res = run({ rows })
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-function-transitions-always-blocks
test('passes when there are no functions', () => {
  const res = run({ rows: [] })
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: could-not-run-exits-zero
test('exits 2 when the transitions list is not valid JSON', () => {
  const res = run({ rows: PAIR, rawList: '{ not json' })
  assert.equal(res.status, 2, res.stderr)
})

// GROUP: could-not-run-exits-zero
test('exits 2 when the transitions list has no transitions array', () => {
  const res = run({ rows: PAIR, rawList: '{"_":"x"}' })
  assert.equal(res.status, 2, res.stderr)
})

// GROUP: could-not-run-exits-zero
test('exits 2 when the database is unreachable', () => {
  const res = run({ rows: undefined })
  assert.equal(res.status, 2, res.stderr)
})

// CONTROL: red
// GROUP: check-function-transitions-always-passes, unlisted-threshold-raised
test('CONTROL: red when an unrecorded pair is present', () => {
  assertFinding(run({ rows: PAIR }), 'save_thing')
})

// CONTROL: green
// GROUP: check-function-transitions-always-blocks
test('CONTROL: green when the same pair is recorded', () => {
  const res = run({ rows: PAIR, list: { transitions: [ENTRY] } })
  assert.equal(res.status, 0, res.stderr)
})
