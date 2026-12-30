// @vitest-environment node
// R-UI-07: the code that the browser gets never reads the clock of the browser.
// Browser code: each `'use client'` file, `instrumentation-client.ts`, and all that they import in
// `apps/web` and `packages/db/src`. An import of a server action or of a type does not count.
// The test reports `Date.now`, `new Date()` without an argument and `Date()`.
// Not covered:
// - another way to the clock: `Date['now']`, a variable that holds `Date`, `performance.timeOrigin`,
//   `Intl.DateTimeFormat().format()` without a date, `File.lastModified`;
// - a package from `node_modules`, and a script in an HTML text;
// - a caller of an excepted function: a schema with `DateOfBirthSchema` that runs in the browser takes
//   the day of the browser. A review looks at a new use of such a schema in a `'use client'` file.
import ts from 'typescript'
import { beforeAll, describe, expect, it } from 'vitest'
import { appFiles, createAppProgram, nodesOf, repoPath } from './endpoint-analysis'
import { isClientFile, loadedFrom, problem } from './result-analysis'

/** `<path>` or `<path>:<function>`, with the reason. Each one must have a match. */
const EXCEPTIONS = {
  'apps/web/lib/stale-deployment.ts':
    'the pause between two automatic reloads must survive a reload, and no user sees it',
  'packages/db/src/schema.ts:maxDateOfBirth': 'only the schemas of the server call it',
}

const START_FILE = 'apps/web/instrumentation-client.ts'
const DB = 'packages/db/src/'
// A file name, not a folder: the compiler resolves an import only in a folder that exists.
const CONTROLS = 'apps/web/lib/__controls__-'

const CONTROL_FILES = {
  'client.tsx': "'use client'\nexport const age = () => Date.now()",
  'start.ts': "'use client'\nimport { age } from './__controls__-helper'\nage()",
  'helper.ts': 'export function age() { return Date.now() }',
  'forms.ts':
    "'use client'\nexport const all = () => [new Date(), new Date, Date(), globalThis.Date.now()]\nexport const get = Date.now",
  'permitted.ts':
    "'use client'\nimport { act } from './__controls__-action'\nimport type { T } from './types'\nexport const day = (t: T) => [new Date(t), Date.parse('x'), act]",
  'action.ts': "'use server'\nexport async function act() { return Date.now() }",
  'types.ts': 'export type T = number\nexport const now = Date.now()',
  'server.ts': 'export const now = () => Date.now()',
}

const isDate = (node: ts.Node) => /^(globalThis\.|window\.)?Date$/.test(node.getText())

const readsClock = (node: ts.Node) =>
  (ts.isPropertyAccessExpression(node) && node.name.text === 'now' && isDate(node.expression)) ||
  (ts.isNewExpression(node) && isDate(node.expression) && !node.arguments?.length) ||
  (ts.isCallExpression(node) && isDate(node.expression))

/** The reads that no exception names, and the exceptions that name no read. */
function problemsOf(reads: string[], exceptions: Record<string, string>): string[] {
  const names = Object.keys(exceptions)
  const isNamed = (read: string, name: string) =>
    read.startsWith(`${name}:`) || read.startsWith(`${name} `)
  return [
    ...reads.filter((read) => !names.some((name) => isNamed(read, name))),
    ...names
      .filter((name) => !reads.some((read) => isNamed(read, name)))
      .map((name) => `unused exception ${name}`),
  ]
}

let reached: string[]
let reads: string[]

beforeAll(() => {
  const program = createAppProgram(
    Object.fromEntries(
      Object.entries(CONTROL_FILES).map(([name, text]) => [CONTROLS + name, text]),
    ),
  )
  const files = appFiles(program)
  for (const file of program.getSourceFiles()) {
    if (repoPath(file).startsWith(DB)) files.set(repoPath(file), file)
  }
  const roots = [...files].filter(([path, file]) => path === START_FILE || isClientFile(file))
  const browser = [
    ...loadedFrom(
      roots.map(([, file]) => file),
      program,
      files,
    ),
  ]
  reached = browser.map(repoPath)
  reads = browser.flatMap((file) =>
    nodesOf(file)
      .filter(readsClock)
      .map((node) => problem(node, node.getText())),
  )
}, 60_000)

const readsIn = (name: string) =>
  reads
    .filter((read) => read.startsWith(CONTROLS + name))
    .map((read) => read.slice(CONTROLS.length))

describe('the clock of the browser', () => {
  it('is read only where an exception names it', () => {
    const app = reads.filter((read) => !read.startsWith(CONTROLS))
    expect(problemsOf(app, EXCEPTIONS)).toEqual([])
  })

  it('is looked for in the start file of the browser, in shared code and in the whole app', () => {
    expect(reached).toEqual(
      expect.arrayContaining([START_FILE, `${DB}schema.ts`, 'apps/web/lib/server-clock.ts']),
    )
    expect(reached.length).toBeGreaterThanOrEqual(400)
  })

  it('is found in a client file', () => {
    expect(readsIn('client.tsx')).toEqual(['client.tsx:age Date.now'])
  })

  it('is found in a helper that a client file imports', () => {
    expect(readsIn('helper.ts')).toEqual(['helper.ts:age Date.now'])
  })

  it('is found in each of its forms', () => {
    expect(readsIn('forms.ts')).toEqual([
      'forms.ts:all new Date()',
      'forms.ts:all new Date',
      'forms.ts:all Date()',
      'forms.ts:all globalThis.Date.now',
      'forms.ts:file Date.now',
    ])
  })

  it.each(['permitted.ts', 'action.ts', 'types.ts', 'server.ts'])(
    'is not reported in %s',
    (name) => {
      expect(readsIn(name)).toEqual([])
    },
  )

  it.each([
    ['a read without an exception', ['a.ts:f Date.now'], {}, ['a.ts:f Date.now']],
    ['a read in an excepted file', ['a.ts:f Date.now'], { 'a.ts': 'why' }, []],
    ['a read in an excepted function', ['a.ts:f Date.now'], { 'a.ts:f': 'why' }, []],
    [
      'a read in another function of the file',
      ['a.ts:f Date.now', 'a.ts:g Date.now'],
      { 'a.ts:f': 'why' },
      ['a.ts:g Date.now'],
    ],
    ['an exception without a read', [], { 'a.ts': 'why' }, ['unused exception a.ts']],
  ])('is judged for %s', (_what, found, exceptions, problems) => {
    expect(problemsOf(found, exceptions)).toEqual(problems)
  })
})
