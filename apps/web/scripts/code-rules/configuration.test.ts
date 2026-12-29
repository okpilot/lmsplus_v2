// @vitest-environment node
// R-AUTH-01, R-AUTH-06, R-SECRET-02: three configuration values stay as they are listed here.
// Import boundaries: `apps/web/lib` holds no `.tsx` file (`.claude/skills/code-style/components.md`),
// the workspace lists no state library (`.claude/skills/nextjs-patterns/SKILL.md`) and `packages/db`
// lists no `react`.
// R-SECRET-02 forbids each new line in the ignore list of the secret scanner. Only remove lines from
// ALLOWED_IGNORE_LINES.
// Not covered:
// - what the gate does with a request that it matches (`apps/web/proxy.test.ts`);
// - a password field with another name or a computed name, or in a schema that `z.object`,
//   `z.strictObject`, `z.looseObject`, `.extend` or `.safeExtend` does not build from an object
//   literal;
// - a schema or a call in `apps/web/scripts` or `apps/web/e2e`;
// - a method under another name, and a method that is not called as `<object>.<method>(…)`, for
//   example after destructuring;
// - that the password of a listed call still comes from its schema;
// - the password minimum of production (R-AUTH-08);
// - a pull request that changes the ignore list and ALLOWED_IGNORE_LINES together. A review flags it;
// - a library that a `package.json` lists under another name (`npm:` alias).
// Not covered yet (#2321): the minimum of 8 characters and the refusal of a leaked password. #2321
// changes every place, the list and PASSWORD_MINIMUM together.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import ts from 'typescript'
import { beforeAll, describe, expect, it } from 'vitest'
import { config } from '../../proxy'

const REPO = join(import.meta.dirname, '../../../..')

const readRepoFile = (path: string) => readFileSync(join(REPO, path), 'utf8')

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
}

// ---- R-AUTH-01: the gate covers each app page ----

describe('request gate', () => {
  it('covers every address of the signed-in app', () => {
    expect(config.matcher).toContain('/app/:path*')
  })
})

// ---- R-AUTH-06: one password minimum ----

const PASSWORD_MINIMUM = 6
const CHANGE_FORM = 'apps/web/app/app/settings/_components/change-password-form.tsx'
const CHANGE_ACTION = 'apps/web/app/app/settings/password-actions.ts'
const NEW_PASSWORD = 'apps/web/lib/auth/new-password-schema.ts'
const LOGIN_FORM = 'apps/web/app/_components/login-form.tsx'
const ANSWER_SCHEMA = 'apps/web/app/app/quiz/actions/check-non-mc-answer-schema.ts'
const RESET_ACTION = 'apps/web/app/auth/reset-password/actions.ts'
const LINK_PASSWORD_SET = 'apps/web/app/auth/set-password/complete-link-password-set.ts'
const CREATE_STUDENT = 'apps/web/app/app/admin/students/actions/create-student.ts'
const TOGGLE_STATUS = 'apps/web/app/app/admin/students/actions/toggle-student-status-mutations.ts'
const RECOVERY_CODE = 'apps/web/lib/auth/recovery-code.ts'

const EXPECTED_PASSWORD_FIELDS = [
  // Sets a password.
  `${NEW_PASSWORD} password ${PASSWORD_MINIMUM}`,
  `${CHANGE_ACTION} password ${PASSWORD_MINIMUM}`,
  `${CHANGE_FORM} password ${PASSWORD_MINIMUM}`,
  // Repeats the password that the same form sets.
  `${NEW_PASSWORD} confirmPassword none`,
  `${CHANGE_FORM} confirmPassword none`,
  // Only checks a password that exists.
  `${LOGIN_FORM} password 1`,
  `${CHANGE_ACTION} currentPassword 1`,
  `${CHANGE_FORM} currentPassword 1`,
  // Four times `...ProgressMetaShape`, which has no password field.
  `${ANSWER_SCHEMA} spread, not read`,
  `${ANSWER_SCHEMA} spread, not read`,
  `${ANSWER_SCHEMA} spread, not read`,
  `${ANSWER_SCHEMA} spread, not read`,
]

/** One line for each call: file, method, and if the call sets a password. */
const EXPECTED_PASSWORD_CALLS = [
  // The password comes from a schema of EXPECTED_PASSWORD_FIELDS.
  `${CHANGE_ACTION} updateUser yes`,
  `${RESET_ACTION} updateUser yes`,
  `${LINK_PASSWORD_SET} updateUser yes`,
  // Sets no password.
  `${CREATE_STUDENT} createUser no`,
  `${TOGGLE_STATUS} updateUserById no`,
  `${TOGGLE_STATUS} updateUserById no`,
  `${RECOVERY_CODE} updateUserById no`,
  `${RECOVERY_CODE} generateLink no`,
]

/** The methods that can set a password, with the position of the argument that holds it. */
const PASSWORD_METHODS = {
  updateUser: 0,
  createUser: 0,
  updateUserById: 1,
  signUp: 0,
  generateLink: 0,
}

/** The object and the arguments of `<object>.<method>(…)`, or undefined. */
function methodCall(node: ts.Node, method: string) {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression))
    return undefined
  if (node.expression.name.text !== method) return undefined
  return { object: node.expression.expression, args: node.arguments }
}

/**
 * The fields of `z.object({…})`, `z.strictObject({…})`, `z.looseObject({…})`,
 * `<schema>.extend({…})` and `<schema>.safeExtend({…})`.
 */
function schemaFields(node: ts.Node): ts.ObjectLiteralElementLike[] {
  const builder =
    methodCall(node, 'object') ??
    methodCall(node, 'strictObject') ??
    methodCall(node, 'looseObject')
  const extension = methodCall(node, 'extend') ?? methodCall(node, 'safeExtend')
  const call = builder?.object.getText() === 'z' ? builder : extension
  return (call?.args ?? []).flatMap((arg) =>
    ts.isObjectLiteralExpression(arg) ? [...arg.properties] : [],
  )
}

/** Reads `z.string()` and `z.string().min(<number>)`. Each other form is `not read`. */
function minimumOf(property: ts.ObjectLiteralElementLike): string {
  if (!ts.isPropertyAssignment(property)) return 'not read'
  const isPlainString = (node: ts.Node) => methodCall(node, 'string')?.object.getText() === 'z'
  if (isPlainString(property.initializer)) return 'none'
  const min = methodCall(property.initializer, 'min')
  const limit = min?.args[0]
  if (!min || !limit || !isPlainString(min.object)) return 'not read'
  return ts.isNumericLiteral(limit) ? limit.text : 'not read'
}

const nameOf = (property: ts.ObjectLiteralElementLike) =>
  property.name && 'text' in property.name ? property.name.text : undefined

function schemaEntries(node: ts.Node): string[] {
  return schemaFields(node).flatMap((property) => {
    if (ts.isSpreadAssignment(property)) return ['spread, not read']
    const name = nameOf(property) ?? ''
    return /password/i.test(name) ? [`${name} ${minimumOf(property)}`] : []
  })
}

function setsPassword(arg: ts.Expression | undefined): string {
  if (!arg || !ts.isObjectLiteralExpression(arg)) return 'not read'
  const names = arg.properties.map(nameOf)
  if (names.includes('password') || names.includes('password_hash')) return 'yes'
  // A spread and a computed key have no name to read.
  return names.includes(undefined) ? 'not read' : 'no'
}

function passwordCallEntries(node: ts.Node): string[] {
  return Object.entries(PASSWORD_METHODS).flatMap(([method, position]) => {
    const call = methodCall(node, method)
    return call ? [`${method} ${setsPassword(call.args[position])}`] : []
  })
}

/** TypeScript takes the language from the file name: JSX is known in `.tsx` and in JavaScript files. */
const parse = (file: string, source: string) =>
  ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)

/** The entries that `read` finds in the syntax tree of a file, each with the file name. */
function entriesIn(tree: ts.SourceFile, read: (node: ts.Node) => string[]): string[] {
  const entries: string[] = []
  const visit = (node: ts.Node) => {
    entries.push(...read(node).map((entry) => `${tree.fileName} ${entry}`))
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return entries
}

/** The values of the setting in the section `[auth]`, up to the next section header. */
function configuredMinimums(toml: string): string[] {
  const lines = toml.split(/\r?\n/)
  const start = lines.indexOf('[auth]')
  if (start === -1) return []
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => /^\s*\[/.test(line))
  return (end === -1 ? rest : rest.slice(0, end))
    .filter((line) => /^\s*minimum_password_length\b/.test(line))
    .map((line) => line.replace(/^[^=]*=/, '').trim())
}

/** Top folders of `apps/web` without app code. A name that starts with a dot is left out too. */
const NO_APP_CODE = ['scripts', 'e2e', 'node_modules', 'coverage', 'public']

/** True for a file or folder of `apps/web`, except under the top folders without app code. */
function isAppPath(path: string): boolean {
  const [, top = ''] = /^apps\/web\/([^/]+)/.exec(path) ?? []
  return top !== '' && !top.startsWith('.') && !NO_APP_CODE.includes(top)
}

function isSource(path: string): boolean {
  return /\.([jt]sx?|[cm][jt]s)$/.test(path) && !/\.(test|spec)\.|\/__integration__\//.test(path)
}

function sourceFiles(): string[] {
  const appEntries = readdirSync(join(REPO, 'apps/web'), { withFileTypes: true }).filter((entry) =>
    isAppPath(`apps/web/${entry.name}`),
  )
  const appFiles = appEntries.flatMap((entry) => {
    const path = join(entry.parentPath, entry.name)
    return entry.isDirectory() ? filesUnder(path) : [path]
  })
  const packageFiles = readdirSync(join(REPO, 'packages'))
    .map((name) => join(REPO, 'packages', name, 'src'))
    .filter((root) => existsSync(root))
    .flatMap(filesUnder)
  return [...appFiles, ...packageFiles]
    .map((path) => relative(REPO, path).split(sep).join('/'))
    .filter(isSource)
}

const passwordFields: string[] = []
const passwordCalls: string[] = []

beforeAll(() => {
  for (const file of sourceFiles()) {
    const tree = parse(file, readRepoFile(file))
    passwordFields.push(...entriesIn(tree, schemaEntries))
    passwordCalls.push(...entriesIn(tree, passwordCallEntries))
  }
}, 60_000)

describe('files that are read for passwords', () => {
  it.each([
    ['apps/web/hooks/x.ts', true],
    ['apps/web/x.ts', true],
    ['apps/web/hooks/x.jsx', true],
    ['apps/web/x.mts', true],
    ['apps/web/x.cts', true],
    ['apps/web/scripts/x.ts', false],
    ['apps/web/e2e/x.ts', false],
  ])('include app code only: %s', (path, expected) => {
    expect(isAppPath(path) && isSource(path)).toBe(expected)
  })

  it.each(['apps/web/proxy.ts', 'apps/web/components/ui/button.tsx', 'packages/db/src/admin.ts'])(
    'include %s',
    (file) => {
      expect(sourceFiles()).toContain(file)
    },
  )

  it.each(['x.tsx', 'x.jsx', 'x.js'])('are read with JSX in them: %s', (file) => {
    const source = "const a = <p>Don't wait {auth.signUp({ password })}</p>"
    expect(entriesIn(parse(file, source), passwordCallEntries)).toEqual([`${file} signUp yes`])
  })
})

describe('password minimum', () => {
  const fieldsOf = (source: string) => entriesIn(parse('form.ts', source), schemaEntries)

  it('is the same in every form and action that sets a password', () => {
    expect(passwordFields.sort()).toEqual([...EXPECTED_PASSWORD_FIELDS].sort())
  })

  it('is the same in the settings of the sign-in service', () => {
    expect(configuredMinimums(readRepoFile('supabase/config.toml'))).toEqual([
      String(PASSWORD_MINIMUM),
    ])
  })

  it.each([
    ['another minimum', "z.object({ password: z.string().min(5, 'Short') })", 'password 5'],
    ['a new field', 'z.strictObject({ newPassword: z.string().min(6) })', 'newPassword 6'],
    ['a loose object', 'z.looseObject({ password: z.string().min(5) })', 'password 5'],
    ['a safe extension', 'Base.safeExtend({ password: z.string().min(5) })', 'password 5'],
    ['a name in lower case', 'Base.extend({ newpassword: z.string() })', 'newpassword none'],
    ['a name in quotes', "z.object({ 'password': z.string().min(6) })", 'password 6'],
    [
      'a minimum from a constant',
      'z.object({ password: z.string().min(MIN) })',
      'password not read',
    ],
    ['a shared schema', 'z.object({ password })', 'password not read'],
    [
      'a spread',
      'const Shape = { password: z.string().min(5) }; z.object({ ...Shape })',
      'spread, not read',
    ],
    ['a second minimum', 'z.object({ password: z.string().min(6).min(8) })', 'password not read'],
  ])('reports a schema field with %s', (_case, source, field) => {
    expect(fieldsOf(source)).toEqual([`form.ts ${field}`])
  })

  it.each([
    ['outside a schema', 'signIn({ password: z.string().min(6) })'],
    ['in an object of another library', 'other.object({ password: z.string().min(6) })'],
  ])('ignores a password property %s', (_case, source) => {
    expect(fieldsOf(source)).toEqual([])
  })

  it.each([
    [
      'one setting and a comment',
      '# minimum_password_length = 9\nminimum_password_length = 6',
      ['6'],
    ],
    ['two settings', 'minimum_password_length = 6\nminimum_password_length = 8', ['6', '8']],
    ['a setting in another section only', '[auth.rate_limit]\nminimum_password_length = 6', []],
    [
      'a second setting in another section',
      'minimum_password_length = 6\n[auth.rate_limit]\nminimum_password_length = 8',
      ['6'],
    ],
  ])('reads the sign-in section with %s', (_case, lines, minimums) => {
    expect(configuredMinimums(`[api]\nenabled = true\n[auth]\n${lines}\n`)).toEqual(minimums)
  })
})

describe('calls that can set a password', () => {
  const callsOf = (source: string) => entriesIn(parse('action.ts', source), passwordCallEntries)

  it('are all known', () => {
    expect(passwordCalls.sort()).toEqual([...EXPECTED_PASSWORD_CALLS].sort())
  })

  it.each([
    ['a value', "auth.updateUser({ password: 'x' })", 'updateUser yes'],
    ['a shorthand value', 'auth.signUp({ email, password })', 'signUp yes'],
    ['a hash', 'admin.createUser({ email, password_hash: hash })', 'createUser yes'],
    ['a second argument', 'admin.updateUserById(id, { password })', 'updateUserById yes'],
    ['a value beside a spread', 'auth.updateUser({ ...rest, password })', 'updateUser yes'],
    ['a sign-up link', "admin.generateLink({ type: 'signup', password })", 'generateLink yes'],
    ['a spread', 'auth.updateUser({ ...fields })', 'updateUser not read'],
    ['a computed key', 'auth.updateUser({ [key]: value })', 'updateUser not read'],
    ['a variable', 'admin.createUser(fields)', 'createUser not read'],
    ['a variable as second argument', 'admin.updateUserById(id, x)', 'updateUserById not read'],
    ['no password', 'auth.updateUser({ data: { password } })', 'updateUser no'],
  ])('are read with %s', (_case, source, call) => {
    expect(callsOf(source)).toEqual([`action.ts ${call}`])
  })

  it('count one by one when they are equal', () => {
    expect(callsOf('auth.updateUser({ password }); auth.updateUser({ password })')).toEqual([
      'action.ts updateUser yes',
      'action.ts updateUser yes',
    ])
  })
})

// ---- R-SECRET-02: no new line in the ignore list ----

const ALLOWED_IGNORE_LINES = [
  '32d212a13e206b7b54c406237fa0c56200e40511:apps/web/app/auth/set-password/actions.test.ts:generic-api-key:31',
  '4acef5d7648344d936eb649f369f613cd560619d:.claude/hooks/check-secrets.repo.test.mjs:stripe-access-token:169',
  '576f2d273789be82ae2f76a7ba1285ce016b9c1b:apps/web/app/app/admin/students/actions/deliver-login-instructions.test.ts:generic-api-key:30',
  '576f2d273789be82ae2f76a7ba1285ce016b9c1b:apps/web/lib/email/templates/login-instructions.test.ts:generic-api-key:7',
  '77f59721492023ae6d3b35433dd2f20ad0902511:apps/web/app/auth/set-password/actions.test.ts:generic-api-key:31',
  '947282611c95a1046c070ef74dcaacf9911b63a3:packages/db/src/__integration__/setup.ts:generic-api-key:4',
  '947282611c95a1046c070ef74dcaacf9911b63a3:packages/db/src/__integration__/setup.ts:generic-api-key:5',
  'f8d806f807c22d8253def938ae48a056bace4ef7:apps/web/app/app/admin/students/actions/deliver-login-instructions.test.ts:generic-api-key:28',
  'f8d806f807c22d8253def938ae48a056bace4ef7:apps/web/lib/email/templates/login-instructions.test.ts:generic-api-key:7',
  'fe3af60dbf1aeda8c348a1838c3a84f7cab2e41b:.claude/hooks/check-secrets.test.mjs:stripe-access-token:232',
]

/** Each line of the file, comments and blank lines included, without the end of the last line. */
function ignoreLines(text: string): string[] {
  return text.replace(/\r?\n$/, '').split(/\r?\n/)
}

describe('ignore list of the secret scanner', () => {
  it('holds only the lines that it already had', () => {
    expect(ignoreLines(readRepoFile('.gitleaksignore'))).toEqual(ALLOWED_IGNORE_LINES)
  })

  it.each([
    ['an added line', 'a\nb\nc\n', ['a', 'b', 'c']],
    ['a repeated line', 'a\nb\nb\n', ['a', 'b', 'b']],
    ['an added comment', '# note\na\nb\n', ['# note', 'a', 'b']],
    ['the same lines', 'a\nb\n', ['a', 'b']],
  ])('counts %s', (_case, text, lines) => {
    expect(ignoreLines(text)).toEqual(lines)
  })
})

// ---- Import boundaries ----

const STATE_LIBRARIES = [
  'redux',
  '@reduxjs/toolkit',
  'zustand',
  'jotai',
  'mobx',
  'recoil',
  'valtio',
]
const DEPENDENCY_GROUPS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
]
const DB_MANIFEST = 'packages/db/package.json'

/** The `package.json` of the root and of each folder in `apps` and `packages` that has one. */
function packageManifests(): string[] {
  const folders = ['apps', 'packages'].flatMap((parent) =>
    readdirSync(join(REPO, parent)).map((name) => `${parent}/${name}`),
  )
  return ['package.json', ...folders.map((folder) => `${folder}/package.json`)].filter((path) =>
    existsSync(join(REPO, path)),
  )
}

function listedDependencies(manifest: string): string[] {
  const json: Record<string, object | undefined> = JSON.parse(readRepoFile(manifest))
  return DEPENDENCY_GROUPS.flatMap((group) => Object.keys(json[group] ?? {}))
}

describe('import boundaries', () => {
  it('keep component files out of the library folder of the app', () => {
    const files = filesUnder(join(REPO, 'apps/web/lib')).map((path) =>
      relative(REPO, path).split(sep).join('/'),
    )
    expect(files).toContain(RECOVERY_CODE)
    expect(files.filter((file) => file.endsWith('.tsx'))).toEqual([])
  })

  it('keep state libraries out of the workspace and React out of the database package', () => {
    const manifests = packageManifests()
    expect(manifests).toEqual(
      expect.arrayContaining(['package.json', 'apps/web/package.json', DB_MANIFEST]),
    )
    expect(listedDependencies(DB_MANIFEST)).toContain('zod')
    const stateLibraries = manifests.flatMap((manifest) =>
      listedDependencies(manifest)
        .filter((name) => STATE_LIBRARIES.includes(name))
        .map((name) => `${manifest} ${name}`),
    )
    expect(stateLibraries).toEqual([])
    expect(listedDependencies(DB_MANIFEST)).not.toContain('react')
  })
})
