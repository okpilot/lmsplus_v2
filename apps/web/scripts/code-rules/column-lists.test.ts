// @vitest-environment node
// R-ACCESS-10: in `apps/web`, a query names its columns.
// App code: the files of `apps/web` without tests, `e2e/` and `scripts/`.
// A query is each `.select(` whose receiver has no type of the DOM library. The type checker gives the
// text of its column list, so a constant counts. A query fails when it has no column list, or when the
// list names no column or holds `*`. A count that returns no row passes:
// `.select('*', { count: 'exact', head: true })`.
// A column list that the type checker cannot read fails, except in the files of `LISTED`. In these
// files, each string or template text with `*` fails.
// Not covered: code in `packages/`; a column list that a caller passes to a function; in a listed file,
// `*` in a text of another file that goes into a built column list; a `select` that is not called as
// `.select(`; if each listed field is needed; database functions.
import ts from 'typescript'
import { beforeAll, describe, expect, it } from 'vitest'
import { appFiles, createAppProgram, nodesOf, repoPath } from './endpoint-analysis'

const CONTROLS = 'apps/web/__controls__'

/**
 * The files with a column list that the test cannot read, with the number of these queries.
 * Each of these queries is a privileged query on the list of CHK-SEC-06.
 */
const LISTED: Record<string, number> = {
  'apps/web/app/app/admin/internal-exams/attempts-queries.ts': 2,
  'apps/web/app/app/admin/internal-exams/queries.ts': 2,
  'apps/web/app/app/admin/students/queries.ts': 2,
  'apps/web/lib/queries/admin-report-helpers.ts': 2,
}

const NO_LIST = 'no column list'
const STAR = '`*` in the column list'
const UNREADABLE = 'a column list that the test cannot read'
const STAR_TEXT = 'a text with `*` in a listed file'

function isDomReceiver(checker: ts.TypeChecker, receiver: ts.Expression): boolean {
  const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver))
  const declarations = type.getProperty('select')?.declarations ?? []
  return (
    declarations.length > 0 &&
    declarations.every((node) => /\/lib\.dom[^/]*\.d\.ts$/.test(node.getSourceFile().fileName))
  )
}

/** True for the options `{ count: 'exact', head: true }` and no other. */
const isCountOptions = (node: ts.Expression | undefined) =>
  node !== undefined &&
  ts.isObjectLiteralExpression(node) &&
  node.properties
    .map((property) => property.getText())
    .sort()
    .join(', ') === "count: 'exact', head: true"

/** What is wrong with the column list of one query. */
function listProblems(checker: ts.TypeChecker, call: ts.CallExpression): string[] {
  const [list, options] = call.arguments
  if (!list) return [NO_LIST]
  const type = checker.getTypeAtLocation(list)
  return (type.isUnion() ? type.types : [type]).flatMap((member) => {
    if (member.flags & ts.TypeFlags.Undefined) return [NO_LIST]
    if (!member.isStringLiteral()) return [UNREADABLE]
    if (member.value === '*' && isCountOptions(options)) return []
    if (member.value.includes('*')) return [STAR]
    return /[a-z]/i.test(member.value) ? [] : [NO_LIST]
  })
}

type Query = { call: ts.CallExpression; problems: string[] }

function queriesOf(checker: ts.TypeChecker, file: ts.SourceFile): Query[] {
  return nodesOf(file).flatMap((node) => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return []
    const { name, expression } = node.expression
    if (name.text !== 'select' || isDomReceiver(checker, expression)) return []
    return [{ call: node, problems: listProblems(checker, node) }]
  })
}

const isText = (node: ts.Node): node is ts.LiteralLikeNode =>
  ts.isStringLiteralLike(node) ||
  ts.isTemplateHead(node) ||
  ts.isTemplateMiddle(node) ||
  ts.isTemplateTail(node)

/** The texts with `*`. `listProblems` judges a text that is the whole column list. */
function starTexts(file: ts.SourceFile, queries: Query[]): ts.Node[] {
  const lists = new Set<ts.Node | undefined>(queries.map(({ call }) => call.arguments[0]))
  return nodesOf(file).filter((node) => isText(node) && node.text.includes('*') && !lists.has(node))
}

const unreadableLists = (checker: ts.TypeChecker, file: ts.SourceFile) =>
  queriesOf(checker, file).filter(({ problems }) => problems.includes(UNREADABLE)).length

const placeOf = (node: ts.Node) => {
  const file = node.getSourceFile()
  return `${repoPath(file)}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`
}

/** The problems of one file. An unreadable list is no problem in a listed file. */
function problemsOf(checker: ts.TypeChecker, file: ts.SourceFile, listed: boolean) {
  const queries = queriesOf(checker, file)
  const found = queries.flatMap(({ call, problems }) =>
    problems
      .filter((problem) => !(listed && problem === UNREADABLE))
      .map((problem) => ({ node: call as ts.Node, problem })),
  )
  const texts = listed ? starTexts(file, queries).map((node) => ({ node, problem: STAR_TEXT })) : []
  return [...found, ...texts]
}

// ---- Controls: small files that stand in the program beside the app ----

const TYPES = `
declare const db: any
declare const flag: boolean
`

type Control = [name: string, text: string, problems: string[]]

const REPORTED: Control[] = [
  ['no column list', `db.from('t').select()`, [NO_LIST]],
  ['`*`', `db.from('t').select('*')`, [STAR]],
  ['`*` after another column', `db.from('t').select('id, *')`, [STAR]],
  ['a column list that is undefined', `db.from('t').select(undefined)`, [NO_LIST]],
  ['an empty column list', `db.from('t').select('')`, [NO_LIST]],
  ['a column list with only a space', `db.from('t').select(' ')`, [NO_LIST]],
  ['a column list with only a comma', `db.from('t').select(',')`, [NO_LIST]],
  ['`*` with a cast', `db.from('t').select('*::text')`, [STAR]],
  ['`*` in quotes', `db.from('t').select('"*"')`, [STAR]],
  ['`*` in an embed', `db.from('t').select('id, users!inner(*)')`, [STAR]],
  ['`*` in a constant', `const COLUMNS = '*'\ndb.from('t').select(COLUMNS)`, [STAR]],
  ['`*` with `count` and without `head`', `db.select('*', { count: 'exact' })`, [STAR]],
  ['`head: false`', `db.select('*', { count: 'exact', head: false })`, [STAR]],
  ['a count that is not exact', `db.select('*', { count: 'planned', head: true })`, [STAR]],
  [
    'count options that a spread can change',
    `db.select('*', { count: 'exact', head: true, ...db })`,
    [STAR],
  ],
  ['`*` in an embed of a count', `db.select('users(*)', { count: 'exact', head: true })`, [STAR]],
  [
    'a list from a function',
    `declare function columns(): string\ndb.from('t').select(columns())`,
    [UNREADABLE],
  ],
  [
    '`*` behind a hand-written client type',
    `type Client = { from(table: string): { select(columns: string): void } }
declare const client: Client
client.from('t').select('*')`,
    [STAR],
  ],
  [
    '`*` behind a type that is a query or an input element',
    `declare const either: HTMLInputElement | { select(columns: string): void }
either.select('*')`,
    [STAR],
  ],
  ['one `*` in a list with two values', `db.from('t').select(flag ? 'id' : '*')`, [STAR]],
]

const NOT_REPORTED: Control[] = [
  ['a column list', `db.from('t').select('id, name, users(id)')`, []],
  ['a count that returns no row', `db.select('*', { count: 'exact', head: true })`, []],
  ['`select()` on an input element', `declare const input: HTMLInputElement\ninput.select()`, []],
  [
    '`select()` on an input element that can be absent',
    `declare const input: HTMLInputElement | null\ninput?.select()`,
    [],
  ],
]

const BUILT = `declare function columns(extra: string): string
declare const more: string
`

const IN_LISTED_FILE: Control[] = [
  [
    '`*` in a constant that feeds a built list',
    `${BUILT}const EMBED = 'users(*)'
db.from('t').select(columns(EMBED))
db.select('*', { count: 'exact', head: true })`,
    [STAR_TEXT],
  ],
  [
    '`*` with a cast in a constant that feeds a built list',
    `${BUILT}const COLUMN = '*::text'\ndb.from('t').select(columns(COLUMN))`,
    [STAR_TEXT],
  ],
  ['`*` at the start of a template', `${BUILT}columns(\`*, \${more}\`)`, [STAR_TEXT]],
  ['`*` inside a template', `${BUILT}columns(\`\${more}, *, \${more}\`)`, [STAR_TEXT]],
  ['`*` at the end of a template', `${BUILT}columns(\`\${more}, *\`)`, [STAR_TEXT]],
  ['no column list', `db.from('t').select()`, [NO_LIST]],
]

const controlPath = (index: number) => `${CONTROLS}/control-${index}.ts`
const CONTROL_TABLE = [...REPORTED, ...NOT_REPORTED, ...IN_LISTED_FILE]
const FIRST_LISTED = REPORTED.length + NOT_REPORTED.length

// The first test that asks for a type waits for the type check of the app.
describe('column lists of the app queries', { timeout: 60_000 }, () => {
  let checker: ts.TypeChecker
  let program: ts.Program
  let app: [string, ts.SourceFile][]

  beforeAll(() => {
    const controls = Object.fromEntries(
      CONTROL_TABLE.map(([, text], index) => [controlPath(index), `export {}\n${TYPES}${text}\n`]),
    )
    program = createAppProgram(controls)
    checker = program.getTypeChecker()
    app = [...appFiles(program)].filter(([path]) => !path.startsWith(CONTROLS))
  }, 120_000)

  const fileAt = (path: string) => {
    const file = appFiles(program).get(path)
    if (!file) throw new Error(`no file ${path}`)
    return file
  }

  it('asks for named columns in each query of the app', () => {
    const read = app.filter(([, file]) => queriesOf(checker, file).length > 0).map(([path]) => path)
    expect(read).toEqual(
      expect.arrayContaining([
        'apps/web/app/app/admin/internal-exams/email-queries.ts',
        'apps/web/lib/queries/answered-item-counts.ts',
        'apps/web/app/app/admin/syllabus/queries.ts',
      ]),
    )

    const problems = app.flatMap(([path, file]) =>
      problemsOf(checker, file, path in LISTED).map(
        ({ node, problem }) => `${placeOf(node)} ${problem}`,
      ),
    )

    expect(problems).toEqual([])
  })

  it('has a column list that it cannot read only in the listed files', () => {
    const unreadable: Record<string, number> = {}
    for (const [path, file] of app) {
      const count = unreadableLists(checker, file)
      if (count > 0) unreadable[path] = count
    }

    expect(unreadable).toEqual(LISTED)
  })

  it.each(REPORTED.map((control, index) => [control[0], index, control[2]] as const))(
    'reports %s',
    (_name, index, problems) => {
      const found = problemsOf(checker, fileAt(controlPath(index)), false)

      expect(found.map(({ problem }) => problem)).toEqual(problems)
    },
  )

  it.each(NOT_REPORTED.map((control, index) => [control[0], index] as const))(
    'does not report %s',
    (_name, index) => {
      const file = fileAt(controlPath(REPORTED.length + index))

      expect(problemsOf(checker, file, false)).toEqual([])
    },
  )

  it.each(IN_LISTED_FILE.map((control, index) => [control[0], index, control[2]] as const))(
    'reports %s in a listed file',
    (_name, index, problems) => {
      const found = problemsOf(checker, fileAt(controlPath(FIRST_LISTED + index)), true)

      expect(found.map(({ problem }) => problem)).toEqual(problems)
    },
  )

  it('counts a list from a function as unreadable, and a missing list not', () => {
    const count = (index: number) =>
      unreadableLists(checker, fileAt(controlPath(FIRST_LISTED + index)))

    expect(count(0)).toBe(1)
    expect(count(IN_LISTED_FILE.length - 1)).toBe(0)
  })
})
