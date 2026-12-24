// @vitest-environment node
// R-AUTH-01, R-AUTH-06, R-SECRET-02: three configuration values stay as the rules say.
// R-SECRET-02 forbids each new line in the ignore list of the secret scanner. Only remove lines from
// ALLOWED_IGNORE_LINES.
// Not covered:
// - what the gate does with a request that it matches (`apps/web/proxy.test.ts`);
// - a password field with another name, or in a schema that `z.object`, `z.strictObject` or `.extend`
//   does not build from an object literal;
// - the password minimum of production (R-AUTH-08);
// - a pull request that changes the ignore list and ALLOWED_IGNORE_LINES together. A review flags it.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { config } from '../../proxy'

const REPO = join(import.meta.dirname, '../../../..')
const APP_DIR = join(REPO, 'apps/web/app')

const readRepoFile = (path: string) => readFileSync(join(REPO, path), 'utf8')

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
}

// ---- R-AUTH-01: the gate covers each app page ----

/** The address of a page folder: no route group, and a sample value for each `[param]`. */
function pageUrl(folder: string): string {
  const segments = folder.split(sep).filter((segment) => !/^\(\w[^)]*\)$/.test(segment))
  return `/${segments.map((segment) => segment.replace(/^\[.*\]$/, 'sample')).join('/')}`
}

function urlsOutsideGate(urls: string[], gate: { matcher: string[] }): string[] {
  return urls.filter((url) => !unstable_doesMiddlewareMatch({ config: gate, url }))
}

const appPageUrls = filesUnder(join(APP_DIR, 'app'))
  .filter((path) => path.endsWith(`${sep}page.tsx`))
  .map((path) => pageUrl(relative(APP_DIR, dirname(path))))

describe('request gate', () => {
  it('covers every page of the signed-in app', () => {
    expect(appPageUrls.length).toBeGreaterThan(0)
    expect(urlsOutsideGate(appPageUrls, config)).toEqual([])
  })

  it('reports each app page when the matcher has no app path', () => {
    const matcher = config.matcher.filter((path) => path !== '/app/:path*')
    expect(urlsOutsideGate(['/app', '/app/docs/sample'], { matcher })).toEqual([
      '/app',
      '/app/docs/sample',
    ])
  })

  it('builds the page address without route groups and with a value for each parameter', () => {
    expect(pageUrl(join('app', '(exam)', 'quiz', '[id]', 'report'))).toBe('/app/quiz/sample/report')
  })
})

// ---- R-AUTH-06: one password minimum ----

const PASSWORD_MINIMUM = 6
const CHANGE_FORM = 'apps/web/app/app/settings/_components/change-password-form.tsx'
const CHANGE_ACTION = 'apps/web/app/app/settings/password-actions.ts'
const NEW_PASSWORD = 'apps/web/lib/auth/new-password-schema.ts'
const LOGIN_FORM = 'apps/web/app/_components/login-form.tsx'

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
]

/** The object and the arguments of `<object>.<method>(…)`, or undefined. */
function methodCall(node: ts.Node, method: string) {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression))
    return undefined
  if (node.expression.name.text !== method) return undefined
  return { object: node.expression.expression, args: node.arguments }
}

/** The fields of `z.object({…})`, `z.strictObject({…})` and `<schema>.extend({…})`. */
function schemaFields(node: ts.Node): ts.ObjectLiteralElementLike[] {
  const builder = methodCall(node, 'object') ?? methodCall(node, 'strictObject')
  const call = builder?.object.getText() === 'z' ? builder : methodCall(node, 'extend')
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

function passwordFields(file: string, source: string): string[] {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind)
  const fields: string[] = []
  const visit = (node: ts.Node) => {
    for (const property of schemaFields(node)) {
      const name = property.name && 'text' in property.name ? property.name.text : ''
      if (/password/i.test(name)) fields.push(`${file} ${name} ${minimumOf(property)}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return fields
}

function configuredMinimums(toml: string): string[] {
  return toml
    .split(/\r?\n/)
    .filter((line) => /^\s*minimum_password_length\b/.test(line))
    .map((line) => line.replace(/^[^=]*=/, '').trim())
}

function sourceFiles(): string[] {
  const packageRoots = readdirSync(join(REPO, 'packages'))
    .map((name) => `packages/${name}/src`)
    .filter((root) => existsSync(join(REPO, root)))
  const roots = ['apps/web/app', 'apps/web/components', 'apps/web/lib', ...packageRoots]
  return roots
    .flatMap((root) => filesUnder(join(REPO, root)))
    .map((path) => relative(REPO, path).split(sep).join('/'))
    .filter((path) => /\.tsx?$/.test(path) && !/\.(test|spec)\.|\/__integration__\//.test(path))
}

describe('password minimum', () => {
  const fieldsOf = (source: string) => passwordFields('form.ts', source)

  it('is the same in every form and action that sets a password', () => {
    const fields = sourceFiles().flatMap((file) => passwordFields(file, readRepoFile(file)))
    expect(fields.sort()).toEqual([...EXPECTED_PASSWORD_FIELDS].sort())
  })

  it('is the same in the settings of the sign-in service', () => {
    expect(configuredMinimums(readRepoFile('supabase/config.toml'))).toEqual([
      String(PASSWORD_MINIMUM),
    ])
  })

  it.each([
    ['another minimum', "z.object({ password: z.string().min(5, 'Short') })", 'password 5'],
    ['a new field', 'z.strictObject({ newPassword: z.string().min(6) })', 'newPassword 6'],
    ['a name in lower case', 'Base.extend({ newpassword: z.string() })', 'newpassword none'],
    ['a name in quotes', "z.object({ 'password': z.string().min(6) })", 'password 6'],
    [
      'a minimum from a constant',
      'z.object({ password: z.string().min(MIN) })',
      'password not read',
    ],
    ['a shared schema', 'z.object({ password })', 'password not read'],
    ['a second minimum', 'z.object({ password: z.string().min(6).min(8) })', 'password not read'],
  ])('reports a schema field with %s', (_case, source, field) => {
    expect(fieldsOf(source)).toEqual([`form.ts ${field}`])
  })

  it('ignores a password property outside a schema', () => {
    expect(fieldsOf('signIn({ password: z.string().min(6) })')).toEqual([])
  })

  it('reports a second setting and ignores a comment', () => {
    const toml = '# minimum_password_length = 9\nminimum_password_length = 6\n'
    expect(configuredMinimums(toml)).toEqual(['6'])
    expect(configuredMinimums(`${toml}minimum_password_length = 8\n`)).toEqual(['6', '8'])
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
