// @vitest-environment node
// R-INPUT-03: the type assertions of the app code are exactly the list in
// `older-assertions.known.json`. Only remove lines from the list.
// App code: the files of `isAppCode` in `source-files.ts` that git tracks.
// An assertion is `x as T` or `<T>x`, without `as const`. `x as unknown as T` is one assertion.
// Not covered:
// - scripts and tests, and files that are not `.ts` or `.tsx`;
// - a pull request that adds a line to the list. The diff of the list shows it;
// - a new assertion that takes the place of a removed one with the same text in the same file;
// - a type guard that is wrong, and the non-null mark `!`;
// - a value of the type `any` that gets another type without `as`.
import ts from 'typescript'
import { beforeAll, describe, expect, it } from 'vitest'
import { nodesOf } from './endpoint-analysis'
import known from './older-assertions.known.json'
import { isAppCode, parseSource, readAppCode } from './source-files'

const isAssertion = (node: ts.Node) =>
  (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) && node.type.getText() !== 'const'

/** The text of each assertion with single spaces, sorted. An assertion of an assertion counts once. */
const assertionsOf = (file: ts.SourceFile) =>
  nodesOf(file)
    .filter((node) => isAssertion(node) && !isAssertion(node.parent))
    .map((node) => node.getText().replace(/\s+/g, ' '))
    .sort()

let files: ReturnType<typeof readAppCode>

beforeAll(() => {
  files = readAppCode()
}, 60_000)

describe('type assertions of the app code', () => {
  it('are exactly the older ones on the list', () => {
    const found = [...files]
      .map(([path, file]) => [path, assertionsOf(file)] as const)
      .filter(([, assertions]) => assertions.length > 0)
    expect({ _: known._, ...Object.fromEntries(found) }).toEqual(known)
  })

  it('are read in the whole app', () => {
    expect(files.size).toBeGreaterThanOrEqual(1100)
  })

  it.each([
    ['an assertion', 'x.ts', 'a as B', ['a as B']],
    ['another type', 'x.ts', 'a as C', ['a as C']],
    ['two equal assertions', 'x.ts', 'a as B; a as B', ['a as B', 'a as B']],
    ['an assertion in angle brackets', 'x.ts', '<B>a', ['<B>a']],
    ['an assertion through unknown', 'x.ts', 'a as unknown as B', ['a as unknown as B']],
    ['an assertion inside another one', 'x.ts', 'f(a as B) as C', ['a as B', 'f(a as B) as C']],
    ['an assertion before as const', 'x.ts', 'a as B as const', ['a as B']],
    ['an assertion on two lines', 'x.ts', 'a as {\n  b: 1\n}', ['a as { b: 1 }']],
    ['an assertion in JSX', 'x.tsx', '<p>{a as B}</p>', ['a as B']],
    ['moved lines', 'x.ts', 'c as D\na as B', ['a as B', 'c as D']],
    ['as const', 'x.ts', 'a as const; <const>b', []],
    ['an import under another name', 'x.ts', "import { a as b } from 'c'", []],
  ])('are read with %s', (_name, path, text, assertions) => {
    expect(assertionsOf(parseSource(path, text))).toEqual(assertions)
  })
})

describe('app code', () => {
  it.each([
    ['apps/web/proxy.ts', true],
    ['apps/web/app/app/admin/scripts/page.tsx', true],
    ['packages/db/src/schema.ts', true],
    ['packages/db/x.ts', false],
    ['.claude/hooks/x.ts', false],
    ['apps/web/postcss.config.mjs', false],
    ['apps/web/proxy.test.ts', false],
    ['apps/web/app/x.spec.tsx', false],
    ['apps/web/css.d.ts', false],
    ['apps/web/e2e/helpers/x.ts', false],
    ['apps/web/scripts/x.ts', false],
    ['packages/db/src/__integration__/x.ts', false],
    ['apps/web/lib/integration-support/x.ts', false],
    ['apps/web/lib/test-support/x.ts', false],
    ['packages/db/src/test-helpers.ts', false],
    ['apps/web/vitest.setup.ts', false],
  ])('has %s: %s', (path, expected) => {
    expect(isAppCode(path)).toBe(expected)
  })
})
