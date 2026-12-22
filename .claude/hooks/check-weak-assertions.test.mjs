// Run: node --test .claude/hooks/check-weak-assertions.test.mjs
// AC1-AC4, AC7: what counts as weak, strong, which test forms and paths are in scope.
import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { one, staged } from './check-weak-assertions.testkit.mjs'

const blocks = (r) => {
  assert.equal(r.status, 1, r.stderr)
  assert.doesNotMatch(r.stderr, /Cannot find module|MODULE_NOT_FOUND/)
  assert.match(r.stderr, /\.test\.tsx?/)
  return r
}
const passes = (r) => assert.equal(r.status, 0, r.stderr)

// CONTROL: red
// GROUP: check-weak-assertions-always-passes
test('blocks a test whose only assertion is toBeDefined and names file and title', () => {
  const r = blocks(staged(one(['expect(x).toBeDefined()'], 'loads the thing')))
  assert.match(r.stderr, /fixture\.test\.ts/)
  assert.match(r.stderr, /loads the thing/)
})

// GROUP: check-weak-assertions-always-passes
test('blocks each weak matcher used alone', () => {
  for (const l of [
    'expect(x).toBeTruthy()',
    'expect(x).toBeFalsy()',
    'expect(x).not.toBeNull()',
    'expect(x).not.toBeUndefined()',
    'expect(fn).toHaveBeenCalled()',
    'expect(fn).toBeCalled()',
    'expect(p).resolves.toBeDefined()',
    'expect(p).rejects.toBeTruthy()',
    'expect(fn).not.toBeNull()',
  ])
    blocks(staged(one([l])))
})

// GROUP: check-weak-assertions-always-passes
test('blocks a test whose assertions are all weak, several of them', () => {
  blocks(
    staged(
      one(['expect(a).toBeDefined()', 'expect(b).toBeTruthy()', 'expect(f).toHaveBeenCalled()']),
    ),
  )
})

// GROUP: check-weak-assertions-drop-not-handling
test('blocks .not.toBeNull and .not.toBeUndefined but passes other negations', () => {
  blocks(staged(one(['expect(x).not.toBeNull()'])))
  blocks(staged(one(['expect(x).not.toBeUndefined()'])))
  passes(staged(one(['expect(x).not.toBe(3)'])))
  passes(staged(one(['expect(x).not.toEqual({})'])))
})

// GROUP: check-weak-assertions-drop-noarg-check
test('toHaveBeenCalled with arguments is not a weak matcher shape; no-arg is', () => {
  blocks(staged(one(['expect(f).toHaveBeenCalled()'])))
  passes(staged(one(['expect(f).toHaveBeenCalledWith(1)'])))
  passes(staged(one(['expect(f).toHaveBeenCalledTimes(2)'])))
})

// CONTROL: green
// GROUP: check-weak-assertions-always-blocks
test('passes a test with one strong assertion next to weak ones', () => {
  passes(staged(one(['expect(x).toBeDefined()', 'expect(x).toEqual({ a: 1 })'])))
})

// GROUP: check-weak-assertions-always-blocks
test('passes every strong matcher kind', () => {
  for (const l of [
    'expect(x).toEqual(1)',
    'expect(x).toBe(1)',
    'expect(f).toHaveBeenCalledWith(1)',
    'expect(f).toHaveBeenCalledTimes(1)',
    'expect(f).toThrow()',
    'expect(x).toMatchSnapshot()',
    'expect(x).toMatchInlineSnapshot()',
    'expect.assertions(1)',
    'expectTypeOf(x).toEqualTypeOf<number>()',
    'expect(p).resolves.toEqual(1)',
  ])
    passes(staged(one(['expect(x).toBeDefined()', l])))
})

// GROUP: check-weak-assertions-always-blocks
test('counts calls to assert* and expect* helpers as strong', () => {
  passes(staged(one(['expect(x).toBeDefined()', 'assertShape(x)'])))
  passes(staged(one(['expect(x).toBeDefined()', 'expectOk(x)'])))
})

// GROUP: check-weak-assertions-always-blocks
test('counts a waitFor / vi.waitFor callback with a strong expect as strong', () => {
  passes(staged(one(['await waitFor(() => { expect(x).toBe(1) })'])))
  passes(staged(one(['await vi.waitFor(() => { expect(x).toEqual(1) })'])))
  blocks(staged(one(['await waitFor(() => { expect(x).toBeTruthy() })'])))
})

// GROUP: check-weak-assertions-always-blocks
test('a test with no assertions is not this guard finding', () => {
  passes(staged(one(['doThing()'])))
  passes(staged(`it('empty', () => {})\n`))
})

// GROUP: check-weak-assertions-always-passes
test('covers it, test, it.each, test.each and .only/.skip/.concurrent forms', () => {
  const weak = ['expect(x).toBeDefined()']
  blocks(staged(one(weak, 't', 'test')))
  blocks(staged(one(weak, 't', 'it.only')))
  blocks(staged(one(weak, 't', 'it.skip')))
  blocks(staged(one(weak, 't', 'test.concurrent')))
  blocks(staged(`it.each([1, 2])('t %s', (n) => {\n  expect(n).toBeTruthy()\n})\n`))
  blocks(staged(`test.each([1, 2])('t %s', (n) => {\n  expect(n).toBeTruthy()\n})\n`))
  blocks(staged(`it.only.each([1])('t %s', (n) => {\n  expect(n).toBeTruthy()\n})\n`))
})

// GROUP: check-weak-assertions-always-passes
test('covers tests inside nested describe blocks and in .tsx files', () => {
  const body = `describe('a', () => {\n  describe('b', () => {\n${one(['expect(x).toBeDefined()'], 'deep')}  })\n})\n`
  const r = blocks(staged(body))
  assert.match(r.stderr, /deep/)
  blocks(staged(one(['expect(x).toBeDefined()']), 'apps/web/components/x.test.tsx'))
})

test('reports only the weak test when a sibling test is strong', () => {
  const r = blocks(
    staged(one(['expect(x).toBe(1)'], 'good') + one(['expect(x).toBeDefined()'], 'bad')),
  )
  assert.match(r.stderr, /bad/)
  assert.doesNotMatch(r.stderr, /good/)
})

// GROUP: check-weak-assertions-always-blocks
test('ignores e2e, worktrees, node_modules and non-test files', () => {
  const weak = one(['expect(x).toBeDefined()'])
  passes(staged(weak, 'apps/web/e2e/fixture.test.ts'))
  passes(staged(weak, '.claude/worktrees/w/apps/web/fixture.test.ts'))
  passes(staged(weak, 'node_modules/pkg/fixture.test.ts'))
  passes(staged(weak, 'apps/web/lib/fixture.ts'))
  passes(staged(weak, 'apps/web/lib/fixture.spec.ts'))
  passes(staged(weak, 'apps/web/lib/fixture.test.mjs'))
})

test('the failure message names the fix', () => {
  const r = blocks(staged(one(['expect(x).toBeDefined()'])))
  assert.match(r.stderr, /toEqual/)
  assert.match(r.stderr, /toHaveBeenCalledWith/)
})

// GROUP: check-weak-assertions-always-passes, check-weak-assertions-ts-as-tsx
test('blocks a weak test in a .ts file after a generic arrow function', () => {
  const body = `const f = async <T>(x: string) => x\nconst g = <T>(x: T): T => {\n  return x\n}\n${one(['expect(x).toBeDefined()'], 'after generic')}`
  const r = blocks(staged(body))
  assert.match(r.stderr, /after generic/)
})

// GROUP: check-weak-assertions-always-passes, check-weak-assertions-ts-as-tsx
test('blocks a weak test in a .ts file after an angle-bracket cast', () => {
  const body = `const v = <Foo>expr\n${one(['expect(x).toBeDefined()'], 'after cast')}`
  const r = blocks(staged(body))
  assert.match(r.stderr, /after cast/)
})

// GROUP: check-weak-assertions-always-passes
test('blocks a weak JSX-using test in a .tsx file', () => {
  const body = `const el = <div>hi</div>\n${one(['expect(el).toBeDefined()'], 'jsx weak')}`
  const r = blocks(staged(body, 'apps/web/components/x.test.tsx'))
  assert.match(r.stderr, /jsx weak/)
})

test('reports exactly the weak test, by title, in a .tsx file with nested JSX', () => {
  const body = `const App = () => (\n  <section>\n    <Item<string> key="a" render={(v: string) => <b>{v}</b>} />\n    <p>hi</p>\n  </section>\n)\n${one(['expect(App).toBeDefined()'], 'tsx weak')}${one(['expect(App).toBeDefined()', 'expect(1).toBe(1)'], 'tsx strong')}`
  const r = blocks(staged(body, 'apps/web/components/x.test.tsx'))
  assert.match(r.stderr, /tsx weak/)
  assert.doesNotMatch(r.stderr, /tsx strong/)
})

// GROUP: check-weak-assertions-tsx-as-ts
test('parses .tsx as TSX: weak-looking call inside JSX text is not a test, while the same body in .ts is', () => {
  const body = `const el = <div>\n  it('jsx text', () => { expect(1).toBeDefined() })\n</div>\n`
  const tsx = staged(body, 'apps/web/components/x.test.tsx')
  assert.equal(tsx.status, 0, tsx.stderr)
  assert.doesNotMatch(tsx.stderr, /jsx text/)
  const ts = staged(body, 'apps/web/lib/x.test.ts')
  assert.equal(ts.status, 1, ts.stderr)
  assert.match(ts.stderr, /jsx text/)
})
