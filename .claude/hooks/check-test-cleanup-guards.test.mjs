// Run: node --test .claude/hooks/check-test-cleanup-guards.test.mjs
// Rules B1 (cleanup DML chains .select), B2 (rpc data cast needs a runtime guard), B3 (cleanup
// steps isolated). Baseline, CLI and wiring: check-test-cleanup-guards.repo.test.mjs.
import './git-env.testkit.mjs'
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

// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b1-finally-context-dropped, check-test-cleanup-guards-b1-finally-context-dropped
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

// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b1-cleanup-file-context-dropped, check-test-cleanup-guards-b1-cleanup-file-context-dropped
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
// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b1-select-detection-ignored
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
      'apps/web/lib/x.ts',
    ),
  )
})

// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-scope-integration-suffix-ignored
test('B1 scans an integration test file anywhere in the repo', () => {
  blocks(
    staged(
      `afterAll(async () => {\n  await a.from('t').delete().eq('id', 1)\n})\n`,
      'apps/web/app/x/y.integration.test.ts',
    ),
    'B1',
  )
})

// GROUP: check-test-cleanup-guards-always-blocks
test('B1 ignores node_modules and .claude/worktrees integration files', () => {
  const src = `afterAll(async () => {\n  await a.from('t').delete().eq('id', 1)\n})\n`
  passes(staged(src, 'apps/web/node_modules/p/y.integration.test.ts'))
  passes(staged(src, '.claude/worktrees/w/apps/web/app/x/y.integration.test.ts'))
})

test('B1 message names the fix', () => {
  const r = staged(`afterAll(async () => {\n  await a.from('t').delete().eq('id', 1)\n})\n`, E2E)
  blocks(r, 'B1')
  assert.match(r.stderr, /cleanup-select/)
  assert.match(r.stderr, /\.select\('id'\)/)
  assert.doesNotMatch(r.stderr, /--update-baseline/)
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
    "typeof data === 'string'",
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

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes
test('B2 does not excuse a cast by a guard that only names a property called data', () => {
  blocks(
    staged(
      `test('x', async () => {\n  const { data } = await sb.rpc('f')\n  expect(seed.data).toBeDefined()\n  use(data as Row[])\n})\n`,
    ),
    'B2',
  )
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks
test('B2 passes a guard that reads a property of the id', () => {
  passes(
    staged(
      `test('x', async () => {\n  const { data } = await sb.rpc('f')\n  expect(Array.isArray(data)).toBe(true)\n  use(data as Row[])\n})\n`,
    ),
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
// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b1-select-detection-ignored
test('B3 passes steps each in their own try/catch reading and pushing error', () => {
  passes(
    staged(
      `afterEach(async () => {\n  const errors = []\n  try {\n    const { error } = await a.from('x').delete().eq('id', 1).select('id')\n    if (error) errors.push(error)\n  } catch (e) {\n    errors.push(e)\n  }\n  try {\n    const { error } = await a.from('y').delete().eq('id', 2).select('id')\n    if (error) errors.push(error)\n  } catch (e) {\n    errors.push(e)\n  }\n  if (errors.length) throw new Error(errors.join())\n})\n`,
    ),
  )
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-try-always-isolated
test('B3: try with no error read is not isolated', () => {
  const r = staged(
    `afterEach(async () => {\n  const errors = []\n  try {\n    await a.from('x').delete().eq('id', 1).select('id')\n  } catch (e) {\n    errors.push(e)\n  }\n  try {\n    await a.from('y').delete().eq('id', 2).select('id')\n  } catch (e) {\n    errors.push(e)\n  }\n})\n`,
  )
  blocks(r, 'B3')
  assert.match(r.stderr, /cleanup-isolation/)
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b1-select-detection-ignored
test('B3: try that reads { error } and checks it is isolated', () => {
  passes(
    staged(
      `afterEach(async () => {\n  const errors = []\n  try {\n    const { error } = await a.from('x').delete().eq('id', 1).select('id')\n    if (error) errors.push(error)\n  } catch (e) {\n    errors.push(e)\n  }\n  try {\n    const { error } = await a.from('y').delete().eq('id', 2).select('id')\n    if (error) errors.push(error)\n  } catch (e) {\n    errors.push(e)\n  }\n  if (errors.length) throw new Error(errors.join())\n})\n`,
    ),
  )
})

// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b1-select-detection-ignored
test('B3 passes steps each followed by an error push', () => {
  passes(
    staged(
      `afterAll(async () => {\n  const errors = []\n  const r1 = await a.from('x').delete().eq('id', 1).select('id')\n  if (r1.error) errors.push(r1.error)\n  const r2 = await a.from('y').delete().eq('id', 2).select('id')\n  if (r2.error) errors.push(r2.error)\n  if (errors.length) throw new Error(errors.join())\n})\n`,
    ),
  )
})

// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b1-select-detection-ignored
test('B3 passes a hook with a single cleanup step', () => {
  passes(
    staged(`afterAll(async () => {\n  await a.from('x').delete().eq('id', 1).select('id')\n})\n`),
  )
})

test('B3 blocks only the bare step when one of two is wrapped', () => {
  const r = staged(
    `afterAll(async () => {\n  const errors = []\n  try {\n    const { error } = await a.from('x').delete().eq('id', 1).select('id')\n    if (error) errors.push(error)\n  } catch (e) {\n    errors.push(e)\n  }\n  await a.from('y').delete().eq('id', 2).select('id')\n  if (errors.length) throw new Error(errors.join())\n})\n`,
  )
  blocks(r, 'B3')
  assert.match(r.stderr, /:9/)
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-walk-top-level-only
test('B3 reaches a try nested in a loop or if in afterEach', () => {
  const r = staged(
    `afterEach(async () => {\n  const errors = []\n  for (const id of ids) {\n    try {\n      await a.from('x').delete().eq('id', id).select('id')\n    } catch (e) {\n      errors.push(e)\n    }\n  }\n  await a.from('y').delete().eq('id', 2).select('id')\n})\n`,
  )
  blocks(r, 'B3')
  const r2 = staged(
    `afterEach(async () => {\n  const errors = []\n  if (go) {\n    await a.from('x').delete().eq('id', 1).select('id')\n  }\n  await a.from('y').delete().eq('id', 2).select('id')\n})\n`,
  )
  blocks(r2, 'B3')
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b1-select-detection-ignored
test('B3 passes nested steps that read and check { error }', () => {
  passes(
    staged(
      `afterEach(async () => {\n  const errors = []\n  for (const id of ids) {\n    const { error } = await a.from('x').delete().eq('id', id).select('id')\n    if (error) errors.push(error)\n  }\n  const { error } = await a.from('y').delete().eq('id', 2).select('id')\n  if (error) errors.push(error)\n  if (errors.length) throw new Error(errors.join())\n})\n`,
    ),
  )
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-push-without-final-throw
test('B3 blocks a push to an array that is never thrown', () => {
  blocks(
    staged(
      `afterAll(async () => {\n  const errors = []\n  const r1 = await a.from('x').delete().eq('id', 1).select('id')\n  if (r1.error) errors.push(r1.error)\n  const r2 = await a.from('y').delete().eq('id', 2).select('id')\n  if (r2.error) errors.push(r2.error)\n})\n`,
    ),
    'B3',
  )
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b1-select-detection-ignored
test('B3 passes pushes into an array thrown or expected empty at the end', () => {
  const body = (end) =>
    `afterAll(async () => {\n  const errors = []\n  const r1 = await a.from('x').delete().eq('id', 1).select('id')\n  if (r1.error) errors.push(r1.error)\n  const r2 = await a.from('y').delete().eq('id', 2).select('id')\n  if (r2.error) errors.push(r2.error)\n  ${end}\n})\n`
  passes(staged(body('if (errors.length) throw new Error(errors.join())')))
  passes(staged(body('expect(errors).toEqual([])')))
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-sibling-push-needs-no-binding
test('B3 blocks a push in the next sibling that reads no binding of the step', () => {
  blocks(
    staged(
      `afterAll(async () => {\n  const errors = []\n  const r1 = await a.from('x').delete().eq('id', 1).select('id')\n  if (other) errors.push('x')\n  const r2 = await a.from('y').delete().eq('id', 2).select('id')\n  if (r2.error) errors.push(r2.error)\n  if (errors.length) throw new Error(errors.join())\n})\n`,
    ),
    'B3',
  )
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b1-select-detection-ignored
test("B3 passes a next-sibling push that reads the step's error binding", () => {
  passes(
    staged(
      `afterAll(async () => {\n  const errors = []\n  const { error: e1 } = await a.from('x').delete().eq('id', 1).select('id')\n  if (e1) errors.push(e1)\n  const { error: e2 } = await a.from('y').delete().eq('id', 2).select('id')\n  if (e2) errors.push(e2)\n  if (errors.length) throw new Error(errors.join())\n})\n`,
    ),
  )
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-helper-call-not-a-step
test('B3 counts an awaited cleanup helper call as a step', () => {
  const r = staged(
    `afterEach(async () => {\n  if (bad) throw new Error('x')\n  await cleanupTestData(ctx)\n  await a.from('y').delete().eq('id', 2).select('id')\n})\n`,
  )
  blocks(r, 'B3')
  assert.match(r.stderr, /fixture\.integration\.test\.ts:3/)
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b1-select-detection-ignored
test('B3 passes a cleanup helper call with no earlier throwing step', () => {
  passes(
    staged(
      `afterEach(async () => {\n  await cleanupTestData(ctx)\n  await a.from('y').delete().eq('id', 2).select('id')\n})\n`,
    ),
  )
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b1-select-detection-ignored
test('B3 passes a cleanup helper call in its own try/catch pushing to errors', () => {
  passes(
    staged(
      `afterEach(async () => {\n  const errors = []\n  try {\n    await cleanupTestData(ctx)\n  } catch (e) {\n    errors.push(e)\n  }\n  try {\n    const { error } = await a.from('y').delete().eq('id', 2).select('id')\n    if (error) errors.push(error)\n  } catch (e) {\n    errors.push(e)\n  }\n  if (errors.length) throw new Error(errors.join())\n})\n`,
    ),
  )
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b2-typeof-object-accepted
test('B2 does not excuse a cast by typeof object or a bare expect', () => {
  for (const guard of [
    'expect(data)',
    'typeof data',
    "if (typeof data !== 'object') throw new Error('x')",
    "if (typeof data !== 'function') throw new Error('x')",
  ]) {
    blocks(
      staged(
        `test('x', async () => {\n  const { data } = await sb.rpc('f')\n  ${guard}\n  use(data as Row[])\n})\n`,
      ),
      'B2',
    )
  }
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks
test('B2 passes not.toBeNull, Array.isArray, typeof primitive, !== null, === null throw, if-not-throw and || disjunct guards', () => {
  for (const guard of [
    'expect(data).not.toBeNull()',
    'expect(data).toBeTruthy()',
    'expect(Array.isArray(data)).toBe(true)',
    "if (typeof data !== 'string') throw new Error('x')",
    "if (data === null) throw new Error('x')",
    "if (data == null) throw new Error('x')",
    "if (!data) throw new Error('x')",
    "if (data === null || typeof data !== 'object') throw new Error('x')",
  ]) {
    passes(
      staged(
        `test('x', async () => {\n  const { data } = await sb.rpc('f')\n  ${guard}\n  use(data as Row[])\n})\n`,
      ),
    )
  }
  passes(
    staged(
      `test('x', async () => {\n  const { data } = await sb.rpc('f')\n  if (data !== null) {\n    use(data as Row[])\n  }\n})\n`,
    ),
  )
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-scope-integration-support-missing
test('B1 scans apps/web/lib/integration-support', () => {
  blocks(
    staged(
      `afterAll(async () => {\n  await a.from('t').delete().eq('id', 1)\n})\n`,
      'apps/web/lib/integration-support/helper.ts',
    ),
    'B1',
  )
})

// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-staged-reads-working-copy, check-test-cleanup-guards-b1-select-detection-ignored
test('staged mode reads the index, not the working copy', () => {
  const dirty = `afterAll(async () => {\n  await a.from('x').delete().eq('id', 1)\n})\n`
  const clean = `afterAll(async () => {\n  await a.from('x').delete().eq('id', 1).select('id')\n})\n`
  passes(stagedSplit(clean, dirty))
  blocks(stagedSplit(dirty, clean), 'B1')
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b2-todefined-restored, check-test-cleanup-guards-b2-prims-undefined-restored, check-test-cleanup-guards-b2-typeof-object-accepted
test('B2 blocks a cast guarded only by toBeDefined, typeof undefined or a property read', () => {
  for (const guard of [
    'expect(data).toBeDefined()',
    "if (typeof data !== 'undefined') {}",
    'expect(data.length).toBe(1)',
  ]) {
    blocks(
      staged(
        `test('x', async () => {\n  const { data } = await sb.rpc('f')\n  ${guard}\n  use(data as Row[])\n})\n`,
      ),
      'B2',
    )
  }
})

const tryStep = (tail) =>
  `afterEach(async () => {\n  const errors = []\n  try {\n    const { error } = await a.from('x').delete().eq('id', 1).select('id')\n    if (error) errors.push(error)\n  } ${tail}\n  try {\n    const { error } = await a.from('y').delete().eq('id', 2).select('id')\n    if (error) errors.push(error)\n  } catch (e) {\n    errors.push(e)\n  }\n  if (errors.length) throw new Error(errors.join())\n})\n`

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-try-always-isolated
test('B3 blocks a try step whose catch is empty', () => {
  blocks(staged(tryStep('catch (e) {}')), 'B3')
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-try-always-isolated
test('B3 blocks a try step whose catch pushes to an array nothing reads', () => {
  blocks(staged(tryStep('catch (e) {\n    other.push(e)\n  }')), 'B3')
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-try-always-isolated
test('B3 blocks a finally-only try step', () => {
  blocks(staged(tryStep('finally {\n    done()\n  }')), 'B3')
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b1-select-detection-ignored
test('B3 passes a try step whose catch pushes to an array thrown at the end', () => {
  passes(staged(tryStep('catch (e) {\n    errors.push(e)\n  }')))
})

const okStep = `  try {\n    const { error } = await a.from('w').delete().eq('id', 9).select('id')\n    if (error) errors.push(error)\n  } catch (e) {\n    errors.push(e)\n  }\n`
const tail = `  if (errors.length) throw new Error(errors.join())\n})\n`

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-try-always-isolated, check-test-cleanup-guards-b3-any-call-checked-suffices
test('B3 blocks a try whose delete has no error binding when another call in it is checked', () => {
  blocks(
    staged(
      `afterAll(async () => {\n  const errors = []\n  try {\n    const { data: ids, error: lookupErr } = await admin.from('x').select('id')\n    if (lookupErr) throw new Error(lookupErr.message)\n    await admin.from('y').delete().in('id', ids).select('id')\n  } catch (e) {\n    errors.push(String(e))\n  }\n${okStep}${tail}`,
    ),
    'B3',
  )
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b1-select-detection-ignored
test('B3 passes a try whose every awaited call has its own error binding checked', () => {
  passes(
    staged(
      `afterAll(async () => {\n  const errors = []\n  try {\n    const { data: ids, error: lookupErr } = await admin.from('x').select('id')\n    if (lookupErr) throw new Error(lookupErr.message)\n    const { error: delErr } = await admin.from('y').delete().in('id', ids).select('id')\n    if (delErr) throw delErr\n  } catch (e) {\n    errors.push(String(e))\n  }\n${okStep}${tail}`,
    ),
  )
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b1-select-detection-ignored, check-test-cleanup-guards-b3-expect-not-accepted
test('B3 passes a try step whose error binding is checked with expect', () => {
  passes(
    staged(
      `afterAll(async () => {\n  const errors = []\n  try {\n    const { error } = await admin.from('z').delete().eq('a', 1).select('id')\n    expect(error).toBeNull()\n  } catch (e) {\n    errors.push(String(e))\n  }\n${okStep}${tail}`,
    ),
  )
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes
test('B2 blocks an outer cast when a callback elsewhere reuses the name data', () => {
  blocks(
    staged(
      `test('x', async () => {\n  const { data, error } = await c.rpc('a')\n  expect(error).toBeNull()\n  rows.map((data) => data.id)\n  use((data as R).id)\n})\n`,
    ),
    'B2',
  )
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b2-shadow-not-honoured
test('B2 passes a cast of a parameter or catch variable that shadows the tainted data', () => {
  for (const inner of [
    'rows.map((data) => (data as R).id)',
    'rows.map(({ data }) => (data as R).id)',
    'try { go() } catch (data) { use(data as R) }',
  ]) {
    passes(
      staged(
        `test('x', async () => {\n  const { data, error } = await c.rpc('a')\n  expect(error).toBeNull()\n  expect(data).not.toBeNull()\n  ${inner}\n})\n`,
      ),
    )
  }
  passes(
    staged(
      `test('x', async () => {\n  const { data } = await c.rpc('a')\n  rows.map((data) => (data as R).id)\n})\n`,
    ),
  )
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-try-bare-error-access-accepted, check-test-cleanup-guards-b3-try-bare-error-access-accepted, check-test-cleanup-guards-b3-try-always-isolated
test('B3 blocks a try whose second call has no own error binding when another call reads r1.error', () => {
  blocks(
    staged(
      `afterAll(async () => {\n  const errors = []\n  try {\n    const r1 = await a.from('x').delete().eq('k', 1).select('id')\n    const { error: e2 } = await a.from('y').delete().eq('k', 1).select('id')\n    if (r1.error) throw new Error(r1.error.message)\n  } catch (e) {\n    errors.push(String(e))\n  }\n${okStep}${tail}`,
    ),
    'B3',
  )
})

const ifStep = (body) =>
  `afterAll(async () => {\n  const errors = []\n  try {\n    ${body}\n  } catch (e) {\n    errors.push(String(e))\n  }\n${okStep}${tail}`

// CONTROL: red
// GROUP: check-test-cleanup-guards-b3-if-body-ignored, check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-try-always-isolated, check-test-cleanup-guards-b3-try-always-isolated, check-test-cleanup-guards-b3-if-body-ignored
test('B3 blocks a try whose only error check is an if that logs without failing', () => {
  blocks(
    staged(
      ifStep(
        `const { error } = await admin.from('z').delete().eq('a', 1).select('id')\n    if (error) console.error(error.message)`,
      ),
    ),
    'B3',
  )
})

// GROUP: check-test-cleanup-guards-b3-if-body-ignored, check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-try-always-isolated, check-test-cleanup-guards-b3-try-always-isolated
test('B3 blocks a try whose only read of the result is an if that logs without failing', () => {
  blocks(
    staged(
      ifStep(
        `const r = await admin.from('z').delete().eq('a', 1).select('id')\n    if (r.data?.length) console.log(r.data)`,
      ),
    ),
    'B3',
  )
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b1-select-detection-ignored, check-test-cleanup-guards-b1-select-detection-ignored
test('B3 passes a try whose error check throws', () => {
  passes(
    staged(
      ifStep(
        `const { error } = await admin.from('z').delete().eq('a', 1).select('id')\n    if (error) throw error`,
      ),
    ),
  )
})

// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b1-select-detection-ignored, check-test-cleanup-guards-b1-select-detection-ignored
test('B3 passes a try whose error check accumulates into an array thrown at the end', () => {
  passes(
    staged(
      ifStep(
        `const { error } = await admin.from('z').delete().eq('a', 1).select('id')\n    if (error) errors.push(error.message)`,
      ),
    ),
  )
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-data-read-counts, check-test-cleanup-guards-b3-try-always-isolated, check-test-cleanup-guards-b3-data-read-counts, check-test-cleanup-guards-b3-try-always-isolated
test('B3 blocks a try whose only check reads r.data and never the error', () => {
  blocks(
    staged(
      ifStep(
        `const r = await admin.from('z').delete().eq('a', 1).select('id')\n    if (r.data?.length === 0) throw new Error('none')`,
      ),
    ),
    'B3',
  )
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-try-bare-error-access-accepted, check-test-cleanup-guards-b3-try-always-isolated, check-test-cleanup-guards-b3-try-bare-error-access-accepted, check-test-cleanup-guards-b3-try-always-isolated
test('B3 blocks a try whose destructured error is unread while another object .error is checked', () => {
  blocks(
    staged(
      ifStep(
        `const { error } = await admin.from('z').delete().eq('a', 1).select('id')\n    if (other.error) throw new Error('x')`,
      ),
    ),
    'B3',
  )
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-helper-scope-ignored, check-test-cleanup-guards-b3-helper-scope-ignored
test('B3 blocks two bare awaited deletes in a function named teardownX', () => {
  blocks(
    staged(
      `async function teardownX() {\n  await a.from('x').delete().eq('id', 1).select('id')\n  await a.from('y').delete().eq('id', 2).select('id')\n}\n`,
    ),
    'B3',
  )
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b1-select-detection-ignored
test('B3 passes a try whose throwing check reads <id>.error', () => {
  passes(
    staged(
      ifStep(
        `const r = await admin.from('z').delete().eq('a', 1).select('id')\n    if (r.error) throw new Error(r.error.message)`,
      ),
    ),
  )
})

// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b1-select-detection-ignored
test('B3 passes a try whose error alias from { error: e } is checked with a throw', () => {
  passes(
    staged(
      ifStep(
        `const { error: e } = await admin.from('z').delete().eq('a', 1).select('id')\n    if (e) throw e`,
      ),
    ),
  )
})

// ---------------------------------------------------------------- B3 round 3

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-helper-call-not-throwing, check-test-cleanup-guards-b3-helper-call-not-a-step, check-test-cleanup-guards-b3-helper-call-not-a-step, check-test-cleanup-guards-b3-helper-call-not-throwing
test('B3 blocks a cleanupReferenceData call followed by another cleanup call in afterAll', () => {
  const r = staged(
    `afterAll(async () => {\n  await cleanupReferenceData(ctx)\n  await cleanupFoo()\n})\n`,
  )
  blocks(r, 'B3')
  assert.match(r.stderr, /fixture\.integration\.test\.ts:3/)
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks
test('B3 passes two bare cleanupTestData calls in afterAll', () => {
  passes(
    staged(`afterAll(async () => {\n  await cleanupTestData(a)\n  await cleanupTestData(b)\n})\n`),
  )
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b3-final-if-throw-ignored, check-test-cleanup-guards-b1-select-detection-ignored, check-test-cleanup-guards-b1-select-detection-ignored, check-test-cleanup-guards-b3-final-if-throw-ignored
test('B3 passes pushes to failures finished by if (failures.length > 0) throw', () => {
  passes(
    staged(
      `afterAll(async () => {\n  const failures = []\n  const r1 = await a.from('x').delete().eq('id', 1).select('id')\n  if (r1.error) failures.push(r1.error)\n  const r2 = await a.from('y').delete().eq('id', 2).select('id')\n  if (r2.error) failures.push(r2.error)\n  if (failures.length > 0) throw new Error('cleanup failed')\n})\n`,
    ),
  )
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-push-without-final-throw, check-test-cleanup-guards-b3-helper-scope-ignored, check-test-cleanup-guards-b3-push-without-final-throw
test('B3 blocks a helper that pushes to errors and ends with return errors', () => {
  blocks(
    staged(
      `async function cleanupX() {\n  const errors = []\n  const r1 = await a.from('x').delete().eq('id', 1).select('id')\n  if (r1.error) errors.push(r1.error)\n  const r2 = await a.from('y').delete().eq('id', 2).select('id')\n  if (r2.error) errors.push(r2.error)\n  return errors\n}\n`,
    ),
    'B3',
  )
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b3-push-adjacent-only, check-test-cleanup-guards-b1-select-detection-ignored, check-test-cleanup-guards-b1-select-detection-ignored, check-test-cleanup-guards-b3-push-adjacent-only
test('B3 passes a push that follows an unrelated statement reading the error binding', () => {
  passes(
    staged(
      `afterAll(async () => {\n  const errors = []\n  const { error: e1 } = await a.from('x').delete().eq('id', 1).select('id')\n  const x = 1\n  if (e1) errors.push(e1.message)\n  const { error: e2 } = await a.from('y').delete().eq('id', 2).select('id')\n  if (e2) errors.push(e2.message)\n  if (errors.length) throw new Error(errors.join())\n})\n`,
    ),
  )
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes
test('B3 message names the after* hook trigger', () => {
  const r = staged(
    `afterAll(async () => {\n  await a.from('x').delete().eq('id', 1).select('id')\n  await a.from('y').delete().eq('id', 2).select('id')\n})\n`,
  )
  blocks(r, 'B3')
  assert.match(r.stderr, /cleanup-isolation/)
  assert.match(r.stderr, /after\* hook/)
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-helper-scope-ignored
test('B3 message names the clean/teardown/purge function trigger', () => {
  const r = staged(
    `async function teardownX() {\n  await a.from('x').delete().eq('id', 1).select('id')\n  await a.from('y').delete().eq('id', 2).select('id')\n}\n`,
  )
  blocks(r, 'B3')
  assert.match(r.stderr, /cleanup-isolation/)
  assert.match(r.stderr, /clean\/teardown\/purge function/)
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-helper-call-not-a-step
test('B3 message names the cleanup helper after a throwing statement trigger', () => {
  const r = staged(
    `afterEach(async () => {\n  if (bad) throw new Error('x')\n  await cleanupTestData(ctx)\n  await a.from('y').delete().eq('id', 2).select('id')\n})\n`,
  )
  blocks(r, 'B3')
  assert.match(r.stderr, /cleanup-isolation/)
  assert.match(r.stderr, /cleanup helper after a throwing statement/)
})

// ---------------------------------------------------------------- B3 round 5

const rpcAuthFirst = `  const { error } = await a.from('t').delete().eq('id', 1).select('id')\n  if (error) throw error\n`

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-rpc-auth-not-a-step, check-test-cleanup-guards-b3-rpc-auth-not-a-step
test('B3 blocks a throwing checked delete followed by an awaited auth.admin call in afterAll', () => {
  blocks(
    staged(`afterAll(async () => {\n${rpcAuthFirst}  await a.auth.admin.deleteUser(uid)\n})\n`),
    'B3',
  )
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-b3-rpc-auth-not-a-step, check-test-cleanup-guards-b3-rpc-auth-not-a-step
test('B3 blocks a throwing checked delete followed by an awaited rpc call in afterAll', () => {
  blocks(
    staged(`afterAll(async () => {\n${rpcAuthFirst}  await a.rpc('soft_delete_x', {})\n})\n`),
    'B3',
  )
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-b1-select-detection-ignored, check-test-cleanup-guards-b1-select-detection-ignored
test('B3 passes a delete step and an auth.admin step each in own try pushing to a final throw', () => {
  passes(
    staged(
      `afterAll(async () => {\n  const errors = []\n  try {\n    const { error } = await a.from('t').delete().eq('id', 1).select('id')\n    if (error) throw error\n  } catch (e) {\n    errors.push(String(e))\n  }\n  try {\n    const { error } = await a.auth.admin.deleteUser(uid)\n    if (error) throw error\n  } catch (e) {\n    errors.push(String(e))\n  }\n  if (errors.length) throw new Error(errors.join())\n})\n`,
    ),
  )
})
