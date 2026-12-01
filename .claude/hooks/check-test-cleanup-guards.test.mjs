// Run: node --test .claude/hooks/check-test-cleanup-guards.test.mjs
// Rules B1 (cleanup DML chains .select), B2 (rpc data cast needs a runtime guard), B3 (cleanup
// steps isolated). Baseline, CLI and wiring: check-test-cleanup-guards.repo.test.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { E2E, staged, stagedSplit } from './check-test-cleanup-guards.testkit.mjs'

const blocks = (r, rule) => {
  assert.equal(r.status, 1, r.stderr)
  assert.match(r.stderr, new RegExp(`${rule} `))
}
const passes = (r) => assert.equal(r.status, 0, r.stderr)

// ---------------------------------------------------------------- B1

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes
test('B1 blocks an unselected delete inside afterAll', () => {
  const r = staged(`afterAll(async () => {\n  await admin.from('t').delete().eq('id', id)\n})\n`)
  blocks(r, 'B1')
  assert.match(r.stderr, /fixture\.integration\.test\.ts:2/)
})

// GROUP: check-test-cleanup-guards-always-passes
test('B1 blocks an unselected update inside afterEach, test.afterEach and finally', () => {
  blocks(
    staged(`afterEach(async () => {\n  await a.from('t').update({ x: 1 }).eq('id', 1)\n})\n`),
    'B1',
  )
  blocks(
    staged(`test.afterEach(async () => {\n  await a.from('t').delete().eq('id', 1)\n})\n`),
    'B1',
  )
  blocks(
    staged(
      `test('x', async () => {\n  try {\n    go()\n  } finally {\n    await a.from('t').delete().eq('id', 1)\n  }\n})\n`,
    ),
    'B1',
  )
})

// GROUP: check-test-cleanup-guards-always-passes
test('B1 blocks an unselected delete inside a function named clean, teardown or purge', () => {
  for (const name of ['cleanupRows', 'teardownAll', 'purgeUsers']) {
    blocks(
      staged(`async function ${name}() {\n  await a.from('t').delete().eq('id', 1)\n}\n`),
      'B1',
    )
  }
})

// GROUP: check-test-cleanup-guards-always-passes
test('B1 blocks an unselected delete anywhere in a file named cleanup or teardown', () => {
  blocks(
    staged(
      `export async function go() {\n  await a.from('t').delete().eq('id', 1)\n}\n`,
      'apps/web/e2e/helpers/cleanup.ts',
    ),
    'B1',
  )
  blocks(
    staged(
      `export async function go() {\n  await a.from('t').delete().eq('id', 1)\n}\n`,
      'apps/web/e2e/teardown.ts',
    ),
    'B1',
  )
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks
test('B1 passes a cleanup delete that chains .select', () => {
  passes(
    staged(
      `afterAll(async () => {\n  const { data } = await a.from('t').delete().eq('id', 1).select('id')\n  expect(data).toHaveLength(1)\n})\n`,
    ),
  )
})

// GROUP: check-test-cleanup-guards-always-blocks
test('B1 passes an unselected delete outside any cleanup context', () => {
  passes(staged(`test('x', async () => {\n  await a.from('t').delete().eq('id', 1)\n})\n`))
})

// GROUP: check-test-cleanup-guards-always-blocks
test('B1 passes a delete with no .from( in the chain, such as Map.delete', () => {
  passes(staged(`afterAll(() => {\n  cache.delete(key)\n})\n`))
})

// GROUP: check-test-cleanup-guards-always-blocks
test('B1 ignores files outside the integration and e2e scopes', () => {
  passes(
    staged(
      `afterAll(async () => {\n  await a.from('t').delete().eq('id', 1)\n})\n`,
      'apps/web/lib/x.test.ts',
    ),
  )
})

test('B1 message names the fix and the baseline route', () => {
  const r = staged(`afterAll(async () => {\n  await a.from('t').delete().eq('id', 1)\n})\n`, E2E)
  blocks(r, 'B1')
  assert.match(r.stderr, /cleanup-select/)
  assert.match(r.stderr, /\.select\('id'\)/)
  assert.match(r.stderr, /--update-baseline/)
})

// ---------------------------------------------------------------- B2

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes
test('B2 blocks a bare as-cast of destructured rpc data', () => {
  const r = staged(
    `test('x', async () => {\n  const { data } = await sb.rpc('f')\n  const r = data as unknown as Row[]\n  use(r)\n})\n`,
  )
  blocks(r, 'B2')
  assert.match(r.stderr, /:3/)
})

// GROUP: check-test-cleanup-guards-always-passes
test('B2 blocks a cast of (await rpc).data, of rpc().data directly and of a property read', () => {
  blocks(
    staged(
      `test('x', async () => {\n  const d = (await sb.rpc('f')).data\n  use(d as Row[])\n})\n`,
    ),
    'B2',
  )
  blocks(staged(`test('x', async () => {\n  use((await sb.rpc('f')).data as Row)\n})\n`), 'B2')
  blocks(
    staged(
      `test('x', async () => {\n  const { data } = await sb.rpc('f')\n  use(data.rows as Row[])\n})\n`,
    ),
    'B2',
  )
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks
test('B2 passes a cast preceded by expect, Array.isArray or typeof on the same id', () => {
  for (const guard of [
    'expect(data).not.toBeNull()',
    'expect(Array.isArray(data)).toBe(true)',
    "if (typeof data !== 'object') throw new Error('x')",
  ]) {
    passes(
      staged(
        `test('x', async () => {\n  const { data } = await sb.rpc('f')\n  ${guard}\n  const r = data as unknown as Row[]\n  use(r)\n})\n`,
      ),
    )
  }
})

// GROUP: check-test-cleanup-guards-always-blocks
test('B2 passes as const and as never casts', () => {
  passes(
    staged(
      `test('x', async () => {\n  const { data } = await sb.rpc('f')\n  use(data as never)\n  const k = ['a'] as const\n})\n`,
    ),
  )
})

// GROUP: check-test-cleanup-guards-always-passes
test('B2 does not excuse a cast by a guard that comes after it', () => {
  blocks(
    staged(
      `test('x', async () => {\n  const { data } = await sb.rpc('f')\n  const r = data as Row[]\n  expect(data).not.toBeNull()\n})\n`,
    ),
    'B2',
  )
})

test('B2 does not excuse a cast by a guard in a different function', () => {
  blocks(
    staged(
      `test('a', async () => {\n  const { data } = await sb.rpc('f')\n  expect(data).not.toBeNull()\n})\ntest('b', async () => {\n  const { data } = await sb.rpc('f')\n  const r = data as Row[]\n})\n`,
    ),
    'B2',
  )
})

test('B2 ignores a cast of data that did not come from rpc', () => {
  passes(
    staged(
      `test('x', async () => {\n  const { data } = await sb.from('t').select('id')\n  const r = data as Row[]\n})\n`,
    ),
  )
})

test('B2 message names the fix', () => {
  const r = staged(
    `test('x', async () => {\n  const { data } = await sb.rpc('f')\n  use(data as Row[])\n})\n`,
  )
  blocks(r, 'B2')
  assert.match(r.stderr, /rpc-cast/)
  assert.match(r.stderr, /expect\(data\)\.not\.toBeNull\(\)/)
})

// ---------------------------------------------------------------- B3

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes
test('B3 blocks two bare awaited deletes in one afterEach', () => {
  const r = staged(
    `afterEach(async () => {\n  await a.from('x').delete().eq('id', 1).select('id')\n  await a.from('y').delete().eq('id', 2).select('id')\n})\n`,
  )
  blocks(r, 'B3')
  assert.match(r.stderr, /cleanup-isolation/)
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks
test('B3 passes steps each in their own try/catch reading and pushing error', () => {
  passes(
    staged(
      `afterEach(async () => {\n  const errors = []\n  try {\n    const { error } = await a.from('x').delete().eq('id', 1).select('id')\n    if (error) errors.push(error)\n  } catch (e) {\n    errors.push(e)\n  }\n  try {\n    const { error } = await a.from('y').delete().eq('id', 2).select('id')\n    if (error) errors.push(error)\n  } catch (e) {\n    errors.push(e)\n  }\n  if (errors.length) throw new Error(errors.join())\n})\n`,
    ),
  )
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes
test('B3: try with no error read is not isolated', () => {
  const r = staged(
    `afterEach(async () => {\n  const errors = []\n  try {\n    await a.from('x').delete().eq('id', 1).select('id')\n  } catch (e) {\n    errors.push(e)\n  }\n  try {\n    await a.from('y').delete().eq('id', 2).select('id')\n  } catch (e) {\n    errors.push(e)\n  }\n})\n`,
  )
  blocks(r, 'B3')
  assert.match(r.stderr, /cleanup-isolation/)
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks
test('B3: try that reads { error } and checks it is isolated', () => {
  passes(
    staged(
      `afterEach(async () => {\n  const errors = []\n  try {\n    const { error } = await a.from('x').delete().eq('id', 1).select('id')\n    if (error) errors.push(error)\n  } catch (e) {\n    errors.push(e)\n  }\n  try {\n    const { error } = await a.from('y').delete().eq('id', 2).select('id')\n    if (error) errors.push(error)\n  } catch (e) {\n    errors.push(e)\n  }\n})\n`,
    ),
  )
})

// GROUP: check-test-cleanup-guards-always-blocks
test('B3 passes steps each followed by an error push', () => {
  passes(
    staged(
      `afterAll(async () => {\n  const errors = []\n  const r1 = await a.from('x').delete().eq('id', 1).select('id')\n  if (r1.error) errors.push(r1.error)\n  const r2 = await a.from('y').delete().eq('id', 2).select('id')\n  if (r2.error) errors.push(r2.error)\n})\n`,
    ),
  )
})

// GROUP: check-test-cleanup-guards-always-blocks
test('B3 passes a hook with a single cleanup step', () => {
  passes(
    staged(`afterAll(async () => {\n  await a.from('x').delete().eq('id', 1).select('id')\n})\n`),
  )
})

test('B3 blocks only the bare step when one of two is wrapped', () => {
  const r = staged(
    `afterAll(async () => {\n  const errors = []\n  try {\n    const { error } = await a.from('x').delete().eq('id', 1).select('id')\n    if (error) errors.push(error)\n  } catch (e) {\n    errors.push(e)\n  }\n  await a.from('y').delete().eq('id', 2).select('id')\n})\n`,
  )
  blocks(r, 'B3')
  assert.match(r.stderr, /:9/)
})

// GROUP: check-test-cleanup-guards-always-passes
test('staged mode reads the index, not the working copy', () => {
  const dirty = `afterAll(async () => {\n  await a.from('x').delete().eq('id', 1)\n})\n`
  const clean = `afterAll(async () => {\n  await a.from('x').delete().eq('id', 1).select('id')\n})\n`
  passes(stagedSplit(clean, dirty))
  blocks(stagedSplit(dirty, clean), 'B1')
})
