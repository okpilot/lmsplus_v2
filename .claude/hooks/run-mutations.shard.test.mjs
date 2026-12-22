// Run: node --test .claude/hooks/run-mutations.shard.test.mjs
//
// `--shard N/M`: `parseShard`, parseArgs integration, `shardSlice` partition, `ciShards` validation.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import * as rm from './run-mutations.mjs'

const { parseArgs, validateDataFile } = rm
const parseShard = (v) => rm.parseShard(v)
const shardSlice = (...a) => rm.shardSlice(...a)

const validData = () => ({
  target: '.claude/hooks/check-file-size-guard.mjs',
  suites: ['.claude/hooks/check-file-size-guard.directive.test.mjs'],
  mutations: [{ id: 'a', find: 'x', replace: 'y', expectRed: ['a'] }],
})

test('parseShard accepts N/M and returns numbers', () => {
  assert.deepEqual(parseShard('2/4'), { shard: { n: 2, m: 4 } })
  assert.deepEqual(parseShard('1/1'), { shard: { n: 1, m: 1 } })
})

// GROUP: shard-n-gt-m-bound-dropped
test('parseShard rejects a malformed or out-of-range value', () => {
  for (const bad of ['0/4', '5/4', '2', 'a/b', '2/0', '1.5/4', '-1/4', '']) {
    assert.match(
      parseShard(bad).error ?? '',
      /--shard must be/,
      `expected an error for ${JSON.stringify(bad)}`,
    )
  }
})

test('parseArgs propagates --shard N/M with --guard to the shard field', () => {
  const r = parseArgs(['--guard', 'check-file-size-guard', '--shard', '2/4'])
  assert.equal(r.error, undefined)
  assert.deepEqual(r.shard, { n: 2, m: 4 })
})

test('parseArgs defaults shard to null', () => {
  assert.equal(parseArgs(['--guard', 'check-file-size-guard']).shard, null)
})

// GROUP: shard-n-gt-m-bound-dropped
test('parseArgs returns an error for an invalid --shard value', () => {
  assert.match(parseArgs(['--guard', 'g', '--shard', '5/4']).error ?? '', /--shard must be/)
  assert.match(parseArgs(['--guard', 'g', '--shard', 'a/b']).error ?? '', /--shard must be/)
})

// GROUP: shard-without-guard-clause-dropped
test('parseArgs rejects --shard without --guard', () => {
  assert.match(parseArgs(['--shard', '1/2']).error ?? '', /--shard only applies/)
})

for (const mode of ['--list', '--coverage', '--update-expected', '--staged']) {
  test(`parseArgs rejects --shard combined with ${mode}`, () => {
    assert.match(
      parseArgs(['--guard', 'g', '--shard', '1/2', mode]).error ?? '',
      /--shard only applies/,
    )
  })
}

// GROUP: shardslice-predicate-always-true
test('shardSlice: for M in 1..5 shards are disjoint, cover every item, keep index order', () => {
  const items = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
  for (let m = 1; m <= 5; m++) {
    const seen = []
    for (let n = 1; n <= m; n++) {
      const slice = shardSlice(items, n, m)
      assert.deepEqual(
        slice,
        items.filter((i) => i % m === n - 1),
      )
      assert.deepEqual(
        slice,
        [...slice].sort((a, b) => a - b),
      )
      seen.push(...slice)
    }
    assert.deepEqual(
      [...seen].sort((a, b) => a - b),
      items,
    )
  }
})

test('shardSlice: an empty shard returns an empty list', () => {
  assert.deepEqual(shardSlice([0, 1], 3, 5), [])
})

test('shardSlice 1/1 returns every item', () => {
  assert.deepEqual(shardSlice(['a', 'b', 'c'], 1, 1), ['a', 'b', 'c'])
})

test('validateDataFile accepts ciShards 1 and 4 and its absence', () => {
  assert.deepEqual(validateDataFile({ ...validData(), ciShards: 1 }), [])
  assert.deepEqual(validateDataFile({ ...validData(), ciShards: 4 }), [])
  assert.deepEqual(validateDataFile(validData()), [])
})

// GROUP: ciShards-integer-check-dropped
test('validateDataFile rejects ciShards 0, -1, 1.5 and "2"', () => {
  for (const bad of [0, -1, 1.5, '2']) {
    assert.match(
      validateDataFile({ ...validData(), ciShards: bad }).join('\n'),
      /ciShards/,
      `expected a problem for ${JSON.stringify(bad)}`,
    )
  }
})
