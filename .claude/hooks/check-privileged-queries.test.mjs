// Run: node --test .claude/hooks/check-privileged-queries.test.mjs
//
// The client is followed, its queries are on the exact list, and each query without an organisation
// filter has a proved reason.
import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  accept,
  assertListed,
  assertPasses,
  assertRefused,
  BASE,
  baseSource,
  holds,
  IMPORT,
  printedLines,
  run,
  SIGN_IN,
  TYPES,
  typesSource,
  withRepo,
} from './check-privileged-queries.testkit.mjs'

const NEW = 'apps/web/lib/new.ts'
const USER = "import { userClient } from '@/lib/user-client'\n"
const RECOVERY = 'apps/web/lib/auth/recovery-code.ts'

const ORG_QUERY_TEXT = "adminClient.from('users').select('id').eq('organization_id', o)"

const byOrg = (name, client = 'adminClient') =>
  `export function ${name}(organizationId: string) {
  return ${client}.from('users').select('id').eq('organization_id', organizationId)
}
`
const byId = (name, table = 'users', value = 'id') =>
  `export function ${name}(id: string, other: string) {
  return adminClient.from('${table}').select('id').eq('id', ${value})
}
`

/** A repo with the base file only passes; `files` added afterwards are refused. */
function refusedWhenAdded(files, named) {
  withRepo({}, (repo) => {
    assertListed(repo)
    for (const [rel, body] of Object.entries(files)) repo.write(rel, body)
    assertRefused(repo, named)
  })
}

/** `before` passes with its list; `after` in place of `file` is refused with the same list. */
function refusedAfter(file, before, after, scopes = [], extra = {}) {
  withRepo({ ...extra, [file]: before }, (repo) => {
    assertListed(repo, scopes)
    repo.write(file, after)
    assertRefused(repo, file)
  })
}

/** `before` passes with its list; `after` passes with the same list. */
function unchangedAfter(file, before, after, scopes = []) {
  withRepo({ [file]: before }, (repo) => {
    assertListed(repo, scopes)
    repo.write(file, after)
    assertPasses(repo)
  })
}

// ---------------------------------------------------------------- scope of the run

// CONTROL: green
// GROUP: check-privileged-queries-always-blocks
test('passes a repo whose list is complete and prints how many files, queries and lines it read', () => {
  const two = `${IMPORT}${byOrg('a')}${byOrg('b')}`
  withRepo({ [NEW]: two }, (repo) => {
    assertListed(repo)
    const { out } = assertPasses(repo)
    assert.match(out, /\b\d+ files\b/)
    assert.match(out, /\b3 queries\b/)
    assert.match(out, /\b3 lines\b/)
  })
})

test('ignores the client in tests, specs, e2e, scripts and integration support', () => {
  const body = `${IMPORT}${byId('find')}`
  withRepo({}, (repo) => {
    assertListed(repo)
    for (const rel of [
      'apps/web/lib/a.test.ts',
      'apps/web/lib/a.spec.ts',
      'apps/web/e2e/helper.ts',
      'apps/web/scripts/seed.ts',
      'apps/web/lib/integration-support/seed.ts',
    ])
      repo.write(rel, body)
    assertPasses(repo)
  })
})

// GROUP: test-in-the-middle-of-a-name-accepted
test('refuses an unlisted query in a file that only has .test. or .spec. inside its name', () => {
  for (const file of ['apps/web/lib/users.test.helpers.ts', 'apps/web/lib/users.spec.data.ts'])
    refusedWhenAdded({ [file]: `${IMPORT}${byOrg('a')}` }, file)
})

// ---------------------------------------------------------------- follow the client

const FIRST_IMPORTS = {
  'an import': `${IMPORT}${byOrg('a')}`,
  'a renamed import': `import { adminClient as db } from '@repo/db/admin'\n${byOrg('a', 'db')}`,
  'a relative path': `import { adminClient } from '../../../packages/db/src/admin'\n${byOrg('a')}`,
}

for (const [label, body] of Object.entries(FIRST_IMPORTS)) {
  test(`refuses an unlisted query of the client reached through ${label}`, () => {
    refusedWhenAdded({ [NEW]: body }, NEW)
  })
}

// GROUP: package-file-not-scanned
test('refuses an unlisted query in a package file that an app file imports', () => {
  for (const reads of ['packages/ui/src/reads', 'packages/ui/reads']) {
    const user = `import { a } from '../../../${reads}'\nexport const b = a\n`
    refusedWhenAdded({ [`${reads}.ts`]: `${IMPORT}${byOrg('a')}`, [NEW]: user }, `${reads}.ts`)
  }
})

// GROUP: whole-supabase-module-accepted
test('refuses createClient through a namespace import and through a default import', () => {
  for (const taken of ['* as s', 's']) {
    const body = `import ${taken} from '@supabase/supabase-js'
export const own = s.createClient('http://local', 'k')
`
    refusedWhenAdded({ [NEW]: body }, NEW)
  }
})

// GROUP: alias-not-followed
test('follows the client through an exported alias, a const alias and a cast', () => {
  const alias = 'apps/web/lib/alias.ts'
  withRepo(
    {
      [alias]: `${IMPORT}export const shared = adminClient as unknown as typeof adminClient\n`,
      [NEW]: `import { shared as db } from '@/lib/alias'
export function a(organizationId: string) {
  const local = db
  return local.from('users').select('id').eq('organization_id', organizationId)
}
`,
    },
    (repo) => {
      const lines = assertListed(repo)
      assert.ok(
        lines.some((l) => l.file === NEW && holds(l, 'users')),
        'query through alias',
      )
      assert.ok(
        lines.some((l) => l.file === alias),
        'hand-over line of the alias',
      )
    },
  )
})

const F1 = 'apps/web/lib/f1.ts'
const F2 = 'apps/web/lib/f2.ts'
const passTwice = (caller = 'adminClient', head = IMPORT) => ({
  [NEW]: `${head}import { first } from '@/lib/f1'\nexport const go = () => first(${caller})\n`,
  [F1]: `import type { SupabaseClient } from '@supabase/supabase-js'
import { second } from '@/lib/f2'
export const first = (c: SupabaseClient) => second(c)
`,
  [F2]: `import type { SupabaseClient } from '@supabase/supabase-js'
export function second(c: SupabaseClient) {
  return c.from('users').select('id').eq('organization_id', 'x')
}
`,
})

// GROUP: parameter-not-followed
test('refuses a new query in a function that receives the client through two functions', () => {
  withRepo(passTwice(), (repo) => {
    const lines = assertListed(repo)
    assert.ok(lines.some((l) => l.file === F2 && holds(l, 'users')))
    const added = "  c.from('courses').select('id')\n  return c.from('users')"
    repo.write(F2, passTwice()[F2].replace("  return c.from('users')", added))
    assertRefused(repo, F2)
  })
})

test('ignores a function that receives only the user client', () => {
  withRepo({}, (repo) => {
    assertListed(repo)
    for (const [rel, body] of Object.entries(passTwice('userClient', USER))) repo.write(rel, body)
    assertPasses(repo)
  })
})

test('ignores a type-only import and a type query of the client', () => {
  withRepo({}, (repo) => {
    assertListed(repo)
    repo.write(
      NEW,
      `import type { adminClient } from '@repo/db/admin'
export type Client = typeof adminClient
`,
    )
    repo.write('apps/web/lib/other.ts', `${IMPORT}export type Other = typeof adminClient\n`)
    assertPasses(repo)
  })
})

const ALIAS = 'apps/web/lib/alias.ts'
const EXPORTED = {
  'export default of its name': ['export default adminClient', "import db from '@/lib/alias'"],
  'export default of a cast': [
    'export default adminClient as unknown as typeof adminClient',
    "import db from '@/lib/alias'",
  ],
  'an export with a new name': [
    'export { adminClient as shared }',
    "import { shared as db } from '@/lib/alias'",
  ],
}

for (const [label, [exported, imported]] of Object.entries(EXPORTED)) {
  // GROUP: default-export-not-listed, default-export-not-followed, export-specifier-not-listed
  test(`lists the hand-over and follows the client through ${label}`, () => {
    withRepo(
      { [ALIAS]: `${IMPORT}${exported}\n`, [NEW]: `${imported}\n${byOrg('a', 'db')}` },
      (repo) => {
        const lines = assertListed(repo)
        assert.equal(lines.filter((l) => l.file === ALIAS && l.alias).length, 1)
        assert.equal(lines.filter((l) => l.file === NEW && holds(l, 'users')).length, 1)
      },
    )
  })
}

// ---------------------------------------------------------------- every other use fails

const OTHER_USES = {
  'a ternary': `${IMPORT}${USER}export const pick = (a: boolean) => {
  const c = a ? adminClient : userClient
  return c.from('users').select('id')
}
`,
  'a default parameter': `${IMPORT}export function a(c = adminClient) {
  return c.from('users').select('id')
}
`,
  destructuring: `${IMPORT}export function a() {
  const { from } = adminClient
  return from
}
`,
  'a later assignment': `${IMPORT}${USER}export function a() {
  let c = userClient
  c = adminClient
  return c.from('users').select('id')
}
`,
  'a property of an object': `${IMPORT}export const deps = { db: adminClient }\n`,
  'a variable that can get a new value': `${IMPORT}export function a(o: string) {
  let c = adminClient
  return c.from('users').select('id').eq('organization_id', o)
}
`,
  'a call of a function that a later statement can replace': `${IMPORT}let audit = (c: unknown) => {}
export const a = () => audit(adminClient)
`,
  'an import with require': `import db = require('@repo/db/admin')
export const deps = { db }
`,
  'an export of the whole module': "export * from '@repo/db/admin'\n",
  'an export of the whole module under a name': "export * as db from '@repo/db/admin'\n",
  'an array': `${IMPORT}export const clients = [adminClient]\n`,
  'a return value': `${IMPORT}export function client() {
  return adminClient
}
`,
  'an import without a use': `${IMPORT}export const a = 1\n`,
  'a call of a function that app code does not declare': `${IMPORT}declare function audit(c: unknown): void
export const a = () => audit(adminClient)
`,
  'an argument after a spread': `${IMPORT}import type { SupabaseClient } from '@supabase/supabase-js'
const load = (o: string, c: SupabaseClient) =>
  c.from('users').select('id').eq('organization_id', o)
export const a = (rest: [string]) => load(...rest, adminClient)
`,
  'import()': `export async function a() {
  const m = await import('@repo/db/admin')
  return m.adminClient.from('users').select('id')
}
`,
  'require()': `declare const require: (m: string) => any
export function a() {
  return require('@repo/db/admin').adminClient.from('users').select('id')
}
`,
}

for (const [label, body] of Object.entries(OTHER_USES)) {
  // GROUP: other-use-accepted, whole-module-accepted, unused-import-accepted,
  // undeclared-function-accepted, spread-argument-accepted, import-with-require-accepted,
  // replaceable-function-accepted, changed-client-variable-accepted,
  // export-of-the-whole-module-accepted
  test(`refuses the client in ${label}, whatever the list holds`, () => {
    withRepo({ [NEW]: body }, (repo) => {
      accept(repo)
      assertRefused(repo, NEW)
    })
  })
}

// GROUP: function-of-an-unread-file-accepted
test('refuses the client in a call of a function from a file that is not scanned', () => {
  const tool = 'export const audit = (c: unknown) => {}\n'
  const body = `${IMPORT}import { audit } from '@/lib/integration-support/audit'
export const a = () => audit(adminClient)
`
  withRepo({ 'apps/web/lib/integration-support/audit.ts': tool, [NEW]: body }, (repo) => {
    accept(repo)
    assert.match(assertRefused(repo, NEW).out, /a function that app code does not declare/)
  })
})

// ---------------------------------------------------------------- from or auth

// GROUP: other-member-accepted
test('refuses a database function call on the client, whatever the list holds', () => {
  withRepo({ [NEW]: `${IMPORT}export const a = () => adminClient.rpc('do_it')\n` }, (repo) => {
    accept(repo)
    assertRefused(repo, NEW)
  })
})

const authCall = `${IMPORT}export const remove = (id: string) => adminClient.auth.admin.deleteUser(id)
`

// GROUP: sign-in-file-dropped
test('accepts a listed sign-in service call in each of the five sign-in files', () => {
  withRepo(Object.fromEntries(SIGN_IN.map((f) => [f, authCall])), (repo) => {
    const lines = assertListed(repo)
    for (const file of SIGN_IN)
      assert.ok(
        lines.some((l) => l.file === file),
        file,
      )
  })
})

// GROUP: sign-in-service-without-a-call-accepted
test('refuses the sign-in service without a direct call in a sign-in file', () => {
  withRepo({ [RECOVERY]: `${IMPORT}export const service = adminClient.auth\n` }, (repo) => {
    accept(repo)
    assertRefused(repo, RECOVERY)
  })
})

// GROUP: sign-in-service-as-an-argument-accepted
test('refuses a sign-in service function that is an argument in a sign-in file', () => {
  const body = `${IMPORT}declare function audit(f: unknown): void
export const a = () => audit(adminClient.auth.admin.deleteUser)
`
  withRepo({ [RECOVERY]: body }, (repo) => {
    accept(repo)
    assert.match(
      assertRefused(repo, RECOVERY).out,
      /the sign-in service is used without a direct call/,
    )
  })
})

// GROUP: sign-in-call-in-any-file
test('refuses a sign-in service call in a sixth file, whatever the list holds', () => {
  withRepo({ [NEW]: authCall }, (repo) => {
    accept(repo)
    assertRefused(repo, NEW)
  })
})

// ---------------------------------------------------------------- the exact list

// CONTROL: red
// GROUP: check-privileged-queries-always-passes, new-line-accepted
test('refuses a new query and prints the line that makes the list complete', () => {
  withRepo({}, (repo) => {
    const listed = assertListed(repo)
    repo.write(NEW, `${IMPORT}${byOrg('added')}`)
    const added = printedLines(assertRefused(repo, NEW)).filter((l) => l.file === NEW)
    assert.equal(added.length, 1)
    repo.list([...listed, ...added])
    assertPasses(repo)
  })
})

test('prints the function, table, command, columns, embeds, filters and helper of a query', () => {
  const body = `${IMPORT}declare const COLUMNS: string
function scoped(q: any, org: string) {
  return q.eq('organization_id', org)
}
export function loadPeople(orgValue: string) {
  return scoped(adminClient.from('users').select(COLUMNS), orgValue)
}
export function countRows(sessionValue: string) {
  return adminClient
    .from('quiz_sessions')
    .select('id, users(email)', { count: 'exact', head: true })
    .eq('id', sessionValue)
}
`
  withRepo({ [NEW]: body }, (repo) => {
    const lines = printedLines(run(repo))
    const people = lines.find((l) => holds(l, 'loadPeople'))
    assert.ok(people && holds(people, NEW, 'users', 'select', 'COLUMNS', 'scoped', 'orgValue'))
    const rows = lines.find((l) => holds(l, 'countRows'))
    assert.ok(rows && holds(rows, 'quiz_sessions', 'count', 'head', 'users', 'sessionValue'))
  })
})

const HOLDERS = {
  'a function inside a function': `export function outer(o: string) {
  const inner = () => ${ORG_QUERY_TEXT}
  return inner
}`,
  'a method of a class': `export class outer {
  load(o: string) {
    return ${ORG_QUERY_TEXT}
  }
}`,
}

for (const [label, body] of Object.entries(HOLDERS)) {
  // GROUP: innermost-declaration-on-the-line, class-not-on-the-line
  test(`names the outermost declaration on the line of a query in ${label}`, () => {
    withRepo({ [NEW]: `${IMPORT}${body}\n` }, (repo) => {
      const line = printedLines(run(repo)).find((l) => l.file === NEW)
      assert.equal(line.function, 'outer')
    })
  })
}

const LISTED = `${IMPORT}${byId('find')}`
const FIND_SCOPE = [[['find'], 'checked row listSessions']]

test('refuses a listed query whose filter value changed', () => {
  refusedAfter(NEW, LISTED, `${IMPORT}${byId('find', 'users', 'other')}`, FIND_SCOPE)
})

test('refuses a listed query whose organisation filter was removed', () => {
  refusedAfter(BASE, baseSource, baseSource.replace(".eq('organization_id', organizationId)", ''))
})

// GROUP: select-options-not-on-the-line
test('refuses a listed query whose select options changed', () => {
  refusedAfter(
    BASE,
    baseSource,
    baseSource.replace("select('id')", "select('id', { count: 'exact', head: true })"),
  )
})

test('refuses a second query equal to a listed one', () => {
  const twice = `${IMPORT}export function a(o: string) {
  adminClient.from('users').select('id').eq('organization_id', o)
}
`
  const thrice = twice.replace(
    '\n}\n',
    "\n  adminClient.from('users').select('id').eq('organization_id', o)\n}\n",
  )
  refusedAfter(NEW, twice, thrice)
})

// GROUP: gone-line-accepted
test('refuses a listed line that is gone', () => {
  withRepo({ [NEW]: `${IMPORT}${byOrg('a')}${byOrg('b')}` }, (repo) => {
    assertListed(repo)
    repo.write(NEW, `${IMPORT}${byOrg('a')}`)
    assertRefused(repo, NEW)
  })
})

const withAdded = (value) => `${IMPORT}export function a(o: string, id: string, other: string) {
  let q = adminClient.from('users').select('id').eq('organization_id', o)
  if (id) q = q.eq('id', ${value})
  return q
}
`

// GROUP: added-filter-not-listed
test('refuses a changed filter that is added to a query held in a variable', () => {
  refusedAfter(NEW, withAdded('id'), withAdded('other'))
})

const ORG_QUERY = "adminClient.from('users').select('id').eq('organization_id', o)"
const HELD = {
  'chosen by a condition': (value) => `export function a(o: string, id: string, other: string) {
  const q = id ? ${ORG_QUERY} : null
  return q.eq('id', ${value})
}`,
  'returned by a function': (value) => `const base = (o: string) => ${ORG_QUERY}
export const a = (o: string, id: string, other: string) => base(o).eq('id', ${value})`,
  'assigned to an earlier variable': (
    value,
  ) => `export function a(o: string, id: string, other: string) {
  let q: any
  q = ${ORG_QUERY}
  return q.eq('id', ${value})
}`,
  'given to a parameter': (
    value,
  ) => `const narrow = (q: any, id: string, other: string) => q.eq('id', ${value})
export const a = (o: string, id: string, other: string) => narrow(${ORG_QUERY}, id, other)`,
  'given to a function of an object': (value) => `const BY: any = {
  one: (q: any, id: string, other: string) => q.eq('id', ${value}),
}
export const a = (o: string, id: string, other: string) => BY[o](${ORG_QUERY}, id, other)`,
  'returned by a function that is called with !': (
    value,
  ) => `const base = (o: string) => ${ORG_QUERY}
export const a = (o: string, id: string, other: string) => base!(o).eq('id', ${value})`,
  'returned by a function that is called in brackets': (
    value,
  ) => `const base = (o: string) => ${ORG_QUERY}
export const a = (o: string, id: string, other: string) => (base)(o).eq('id', ${value})`,
  'returned by a function that is declared with satisfies': (
    value,
  ) => `const base = ((o: string) => ${ORG_QUERY}) satisfies (o: string) => unknown
export const a = (o: string, id: string, other: string) => base(o).eq('id', ${value})`,
  'returned by a function of an object': (
    value,
  ) => `const repo = { base: (o: string) => ${ORG_QUERY} }
export const a = (o: string, id: string, other: string) => repo.base(o).eq('id', ${value})`,
  'returned by a method of an object': (value) => `const repo = {
  base(o: string) {
    return ${ORG_QUERY}
  },
}
export const a = (o: string, id: string, other: string) => repo.base(o).eq('id', ${value})`,
  'returned by a method of a class': (value) => `class Repo {
  base(o: string) {
    return ${ORG_QUERY}
  }
}
const repo = new Repo()
export const a = (o: string, id: string, other: string) => repo.base(o).eq('id', ${value})`,
}

for (const [label, body] of Object.entries(HELD)) {
  // GROUP: conditional-query-not-followed, returned-query-not-followed,
  // assigned-query-not-followed, query-parameter-not-followed, object-of-functions-not-followed,
  // member-call-missed, wrapped-call-missed, wrapped-function-not-named,
  // function-of-an-object-not-named
  test(`refuses a changed filter that is added to a query ${label}`, () => {
    refusedAfter(NEW, `${IMPORT}${body('id')}\n`, `${IMPORT}${body('other')}\n`)
  })
}

test('refuses a changed filter that is added to a query of a namespace import', () => {
  const reads = `${IMPORT}export const base = (o: string) => ${ORG_QUERY}\n`
  const body = (value) => `import * as reads from '@/lib/reads'
export const a = (o: string, id: string, other: string) => reads.base(o).eq('id', ${value})
`
  refusedAfter(NEW, body('id'), body('other'), [], { 'apps/web/lib/reads.ts': reads })
})

const UNKNOWN_PLACES = {
  'a property of an object': `export const a = (o: string) => ({ people: ${ORG_QUERY} })`,
  'an object by the name of its variable': `export function a(o: string) {
  const people = ${ORG_QUERY}
  return { people }
}`,
  'an array': `export const a = (o: string) => [${ORG_QUERY}]`,
  'a call of a function that app code does not declare': `declare function audit(q: unknown): void
export const a = (o: string) => audit(${ORG_QUERY})`,
  'a call through an object that also holds another value': `const other = (q: any) => q
const BY: any = { one: (q: any) => q, two: other }
export const a = (o: string) => BY[o](${ORG_QUERY})`,
  'an argument that the parameter takes apart': `const pick = ({ eq }: any) => eq
export const a = (o: string) => pick(${ORG_QUERY})`,
  'an argument of a rest parameter': `const all = (...queries: any[]) => queries
export const a = (o: string) => all(${ORG_QUERY})`,
  'an operator that is no assignment': `export const a = (o: string, held: any) => held ?? ${ORG_QUERY}`,
  'an assignment to a property': `export function a(o: string, box: any) {
  box.people = ${ORG_QUERY}
}`,
  'an object, as the value of an assignment': `export function a(o: string) {
  let held: any
  return { people: (held = ${ORG_QUERY}) }
}`,
  'a filter in square brackets': `export const a = (o: string) => ${ORG_QUERY}['eq']('id', o)`,
}

for (const [label, body] of Object.entries(UNKNOWN_PLACES)) {
  // GROUP: unknown-place-accepted, one-unknown-receiver-accepted, other-operator-is-an-assignment,
  // value-of-an-assignment-not-followed, query-in-any-array-accepted
  test(`refuses a query in ${label}, whatever the list holds`, () => {
    withRepo({ [NEW]: `${IMPORT}${body}\n` }, (repo) => {
      accept(repo)
      assert.match(assertRefused(repo, NEW).out, /a query in a place that the guard cannot follow/)
    })
  })
}

const KNOWN_PLACES = {
  'after await': `export const a = async (o: string) => ({ people: await ${ORG_QUERY} })`,
  'as a statement of its own': `export function a(o: string) {
  ${ORG_QUERY}
}`,
  'after void': `export const a = (o: string) => ({ none: void ${ORG_QUERY} })`,
  'before then()': `export function a(o: string) {
  const people = (${ORG_QUERY} as any).then((r: any) => r.data)
  return { people }
}`,
  'in the array of Promise.all': `export const a = (o: string) => Promise.all([${ORG_QUERY}])`,
  'in the array of Promise.allSettled': `export const a = (o: string) =>
  Promise.allSettled([${ORG_QUERY}])`,
  'whose type another variable takes': `export async function a(o: string) {
  const people = ${ORG_QUERY}
  let next: typeof people
  next = people
  await next
}`,
}

for (const [label, body] of Object.entries(KNOWN_PLACES)) {
  // GROUP: query-after-await-refused, query-as-a-statement-refused, query-after-void-refused,
  // query-in-promise-all-refused, query-in-promise-all-settled-refused, query-before-then-refused,
  // type-of-a-query-refused
  test(`accepts a listed query ${label}`, () => {
    withRepo({ [NEW]: `${IMPORT}${body}\n` }, (repo) => {
      assertListed(repo)
    })
  })
}

// GROUP: import-of-a-query-refused
test('lists a filter that another file adds to an exported query', () => {
  const held = `${IMPORT}const o = 'x'\nexport const people = ${ORG_QUERY}\n`
  const narrow = `import { people } from '@/lib/alias'
export const a = async (id: string) => await people.eq('id', id)
`
  withRepo({ [ALIAS]: held, [NEW]: narrow }, (repo) => {
    assert.ok(assertListed(repo).some((l) => l.file === NEW && holds(l, "eq('id', id)")))
  })
})

const handOver = (second) => `${IMPORT}import type { SupabaseClient } from '@supabase/supabase-js'
function load(c: SupabaseClient, id: string) {
  return c.from('users').select('id').eq('organization_id', id)
}
export function a(first: string, other: string) {
  return load(adminClient, first)${second}
}
`

test('refuses a second call that passes the client with another id', () => {
  refusedAfter(NEW, handOver(''), handOver(' && load(adminClient, other)'))
})

test('accepts a listed call written with other line breaks', () => {
  unchangedAfter(
    NEW,
    handOver(''),
    handOver('').replace('load(adminClient, first)', 'load(\n    adminClient,\n    first,\n  )'),
  )
})

// GROUP: order-on-the-line
test('accepts a listed query after a change to its order, range, limit or a comment', () => {
  unchangedAfter(
    BASE,
    baseSource,
    baseSource.replace(
      ".eq('organization_id', organizationId)",
      `// a new comment
    .eq('organization_id', organizationId)
    .order('id', { ascending: false })
    .range(0, 9)
    .limit(10)`,
    ),
  )
})

test('refuses a new sign-in service call in a listed sign-in file', () => {
  refusedAfter(
    RECOVERY,
    authCall,
    `${authCall}export const read = (id: string) => adminClient.auth.admin.getUserById(id)\n`,
  )
})

test('ignores an array filter and a user-client query in a listed file', () => {
  unchangedAfter(
    BASE,
    baseSource,
    `${USER}${baseSource}export const evens = (n: number[]) => n.filter((x) => x % 2 === 0)
export const mine = (id: string) => userClient.from('users').select('id').eq('id', id)
`,
  )
})

// GROUP: double-line-accepted
test('refuses a list that holds the same line twice', () => {
  withRepo({}, (repo) => {
    const lines = assertListed(repo)
    repo.list([...lines, ...lines])
    assertRefused(repo, BASE)
  })
})

// GROUP: list-shape-not-checked
test('exits 2 when a line of the list names no file', () => {
  withRepo({}, (repo) => {
    repo.list([...assertListed(repo), { function: 'a' }])
    const r = run(repo)
    assert.equal(r.status, 2, r.out)
  })
})

// ---------------------------------------------------------------- the command of a query

const NO_COMMAND = {
  'a bare from() held in a variable': `export function a(o: string) {
  const people = adminClient.from('users')
  return people.select('id').eq('organization_id', o)
}`,
  'a bare from() put in an object': "export const a = { people: adminClient.from('users') }",
  'a bare from() given to a helper': `const load = (q: any, o: string) => q.select('id').eq('organization_id', o)
export const a = (o: string) => load(adminClient.from('users'), o)`,
}

for (const [label, body] of Object.entries(NO_COMMAND)) {
  // GROUP: from-without-command-accepted
  test(`refuses ${label}, whatever the list holds`, () => {
    withRepo({ [NEW]: `${IMPORT}${body}\n` }, (repo) => {
      accept(repo)
      assert.match(assertRefused(repo, NEW).out, /write the command in the chain of from\(\)/)
    })
  })
}

// GROUP: later-command-accepted
test('refuses a select that a later statement adds to a write, whatever the list holds', () => {
  const body = `${IMPORT}export function a(o: string) {
  const q = adminClient.from('users').insert({ organization_id: o })
  return q.select('id, secrets(id)')
}
`
  withRepo({ [NEW]: body }, (repo) => {
    accept(repo)
    assertRefused(repo, NEW)
  })
})

const TWO_SELECTS = {
  'a read': "select('id').select('id, secrets(*)')",
  'a write': "insert({ organization_id: orgId }).select('id').select('*')",
}

for (const [label, call] of Object.entries(TWO_SELECTS)) {
  // GROUP: second-select-accepted
  test(`refuses a second select in the chain of ${label}, whatever the list holds`, () => {
    withRepo({ [NEW]: write(`${call}.eq('organization_id', orgId)`) }, (repo) => {
      accept(repo)
      assert.match(assertRefused(repo, NEW).out, /write one select\(\)/)
    })
  })
}

// GROUP: table-name-in-a-variable-accepted
test('refuses a table name that is no literal text, whatever the list holds', () => {
  const body = `${IMPORT}const courses = 'users'
export const find = (id: string) => adminClient.from(courses).select('id').eq('id', id)
`
  withRepo({ [NEW]: body }, (repo) => {
    repo.list([
      ...accept(repo).filter((l) => l.file !== NEW),
      {
        file: NEW,
        function: 'find',
        table: 'courses',
        command: 'select',
        filters: ["eq('id', id)"],
        scope: 'reference table',
      },
    ])
    assert.match(assertRefused(repo, NEW).out, /write the table name as a literal text/)
  })
})

// ---------------------------------------------------------------- the column list on the line

/** The line of the one query of NEW whose column list is `expr`. */
function columnLine(expr, declarations = '') {
  const body = `${IMPORT}${declarations}
export function load(organizationId: string, flag: boolean) {
  return adminClient.from('users').select(${expr}).eq('organization_id', organizationId)
}
`
  return withRepo({ [NEW]: body }, (repo) => printedLines(run(repo)).find((l) => l.file === NEW))
}

const LITERAL_EMBEDS = {
  "'id, secrets(id)'": ['secrets'],
  "'id, secrets!inner(id)'": ['secrets!inner'],
  "'id, alias:secrets!fk!inner(id, deep(id))'": ['secrets!fk!inner', 'deep'],
  "'id, ...secrets(id)'": ['secrets'],
  "'id, ...secrets!inner(id)'": ['secrets!inner'],
  "'id, amount.sum()'": undefined,
  "'id, secrets !inner (id)'": ['secrets!inner'],
  '\'id, "secrets"(id)\'': ['secrets'],
}

for (const [columns, embeds] of Object.entries(LITERAL_EMBEDS)) {
  // GROUP: spread-embed-missed, white-space-and-quotes-kept
  test(`gives the embeds of the column list ${columns}`, () => {
    assert.deepEqual(columnLine(columns).embeds, embeds)
  })
}

// GROUP: hint-dropped
test('refuses a listed query whose embed changed its hint', () => {
  const body = (embed) => `${IMPORT}export const a = (o: string) =>
  adminClient.from('users').select('id, ${embed}(id)').eq('organization_id', o)
`
  refusedAfter(NEW, body('secrets'), body('secrets!inner'))
})

// GROUP: star-not-on-the-line
test('shows a star of a literal column list on the line, and no plain column', () => {
  assert.equal(columnLine("'*'").columns, '*')
  assert.equal(columnLine("'id, secrets(*)'").columns, '*')
  assert.equal(columnLine("'id, email'").columns, undefined)
})

const ALL_COLUMNS = {
  'a read whose select() lost its argument': [
    "select('id').eq('organization_id', orgId)",
    "select().eq('organization_id', orgId)",
  ],
  'a read whose select() gets undefined': [
    "select('id').eq('organization_id', orgId)",
    "select(undefined).eq('organization_id', orgId)",
  ],
  'a write whose select() lost its argument': [
    "insert({ organization_id: orgId }).select('id')",
    'insert({ organization_id: orgId }).select()',
  ],
}

for (const [label, [before, after]] of Object.entries(ALL_COLUMNS)) {
  // GROUP: select-without-a-list-not-a-star, undefined-list-not-a-star
  test(`shows a star and refuses the listed line for ${label}`, () => {
    withRepo({ [NEW]: write(before) }, (repo) => {
      assertListed(repo)
      repo.write(NEW, write(after))
      const lines = printedLines(assertRefused(repo, NEW))
      assert.ok(lines.some((l) => l.file === NEW && l.columns === '*'))
    })
  })
}

const S = "'secrets!inner(id)'"
const BUILT_COLUMNS = {
  'a template with a constant': [`\`id, \${S}\``, `const S = ${S}`],
  'the first branch of a conditional': [`flag ? ${S} : 'id'`],
  'the second branch of a conditional': [`flag ? 'id' : ${S}`],
  'a sum of texts': [`'id, ' + ${S}`],
  'an argument of a call': [`join(${S})`, 'const join = (c: string) => "id, " + c'],
  'the body of a called function': ['cols()', `function cols() { return ${S} }`],
  'a function that a called function calls': [
    'cols()',
    `const inner = () => ${S}\nconst cols = () => inner()`,
  ],
  'a destructured value': [
    'embed',
    `const pick = () => ({ embed: ${S} })\nconst { embed } = pick()`,
  ],
  'a property of a constant object': ['COLS.people', `const COLS = { people: ${S} }`],
  'a value that a later statement assigns': ['cols', `let cols = 'id'\ncols += ${S}`],
  'a value that a later statement pushes': [
    'cols.join()',
    `const cols: any = ['id']\ncols.push(${S})`,
  ],
  'a value that a later statement pushes through a cast': [
    'cols.join()',
    `const cols: any = ['id']\n;(cols as string[]).push(${S})`,
  ],
  'a name apart from its bracket': [`\`\${T}!inner(id)\``, "const T = 'secrets'", ['secrets']],
  'a hint apart from its name': [
    `\`secrets!\${H}(id)\``,
    "const H = 'inner'",
    ['secrets', 'inner'],
  ],
}

for (const [label, [expr, declarations, embeds]] of Object.entries(BUILT_COLUMNS)) {
  // GROUP: name-apart-missed, name-before-a-hint-missed, template-text-not-read,
  // first-branch-not-read, second-branch-not-read, call-arguments-not-read, declaration-not-read,
  // destructured-value-not-read, later-value-not-read, assigned-value-not-read,
  // pushed-value-not-read, value-through-a-cast-not-read
  test(`gives the embeds of a column list built with ${label}`, () => {
    assert.deepEqual(columnLine(expr, declarations).embeds, embeds ?? ['secrets!inner'])
  })
}

const CALLERS = {
  'a parameter of its function': `const load = (cols: string, o: string) => QUERY
export const a = (o: string) => load(${S}, o)`,
  'a parameter two functions up': `const load = (cols: string, o: string) => QUERY
const middle = (c: string, o: string) => load(c, o)
export const a = (o: string) => middle(${S}, o)`,
  'a parameter of a member of an object': `const reads = { load: (cols: string, o: string) => QUERY }
export const a = (o: string) => reads.load(${S}, o)`,
  'a parameter of a function that is called in brackets': `const load = (cols: string, o: string) => QUERY
export const a = (o: string) => (load)(${S}, o)`,
  'a parameter of a function that is called with !': `const load = (cols: string, o: string) => QUERY
export const a = (o: string) => load!(${S}, o)`,
  'a parameter of a function that is declared with satisfies': `const load = ((cols: string, o: string) =>
  QUERY) satisfies (cols: string, o: string) => unknown
export const a = (o: string) => load(${S}, o)`,
  'a destructured parameter': `const load = ({ cols, o }: any) => QUERY
export const a = (o: string) => load({ cols: ${S}, o })`,
  'a parameter that a later statement extends': `export function a(cols: string, o: string) {
  cols += ${S}
  return QUERY
}`,
  'the list of a loop': `export function a(o: string) {
  for (const cols of [${S}]) return QUERY
}`,
  'a parameter after a spread': `const load = (o: string, x: string, cols: string) => QUERY
export const a = (rest: [string, string]) => load(...rest, ${S})`,
}
const BY_CALLER = "adminClient.from('users').select(cols).eq('organization_id', o)"

for (const [label, body] of Object.entries(CALLERS)) {
  // GROUP: member-call-missed, wrapped-call-missed, wrapped-function-not-named,
  // function-of-an-object-not-named, destructured-value-not-read, later-value-not-read,
  // assigned-value-not-read, loop-list-not-read, callers-not-read, caller-not-opened,
  // spread-argument-not-read, later-value-of-a-parameter-not-read
  test(`gives the embeds of a column list that comes from ${label}`, () => {
    withRepo({ [NEW]: `${IMPORT}${body.replace('QUERY', BY_CALLER)}\n` }, (repo) => {
      const line = printedLines(run(repo)).find((l) => l.columns === 'cols')
      assert.deepEqual(line.embeds, ['secrets!inner'])
    })
  })
}

// GROUP: rest-parameter-read-as-one-argument
test('gives the embeds of a column list that comes from a rest parameter', () => {
  const body = `const load = (...cols: string[]) => adminClient.from('users').select(cols.join())
export const a = () => load('id', 'users(*)')`
  withRepo({ [NEW]: `${IMPORT}${body}\n` }, (repo) => {
    const line = printedLines(run(repo)).find((l) => l.columns === 'cols.join()')
    assert.deepEqual(line.embeds, ['users'])
  })
})

// GROUP: late-caller-not-read, caller-not-opened
test('gives the embeds of a caller that the column list itself calls', () => {
  // The walk reads the body of `wrap` before it learns that `wrap` calls the query too.
  const body = `const wrap = (c: string, o: string): any => o ? load(c, o) : c
const load = (cols: string, o: string): any =>
  adminClient.from('users').select(wrap('id', '') + cols).eq('organization_id', o)
export const a = (o: string) => wrap(${S}, o)`
  withRepo({ [NEW]: `${IMPORT}${body}\n` }, (repo) => {
    const line = printedLines(run(repo)).find((l) => l.table === 'users' && l.file === NEW)
    assert.deepEqual(line.embeds, ['secrets!inner'])
  })
})

// ---------------------------------------------------------------- who needs a scope

const write = (call) => `${IMPORT}export function save(orgId: string, id: string, role: string) {
  const rest = { id }
  return adminClient.from('users').${call}
}
`

const NO_SCOPE_NEEDED = {
  'an organisation filter in its own chain': write("select('id').eq('organization_id', orgId)"),
  'an insert with a literal organization_id': write('insert({ id, organization_id: orgId })'),
  'an upsert that ignores duplicates': write(
    "upsert({ id, organization_id: orgId }, { onConflict: 'id', ignoreDuplicates: true })",
  ),
  'an upsert whose conflict columns hold organization_id': write(
    "upsert({ id, organization_id: orgId }, { onConflict: 'id, organization_id' })",
  ),
}

for (const [label, body] of Object.entries(NO_SCOPE_NEEDED)) {
  test(`accepts, with no scope, a query with ${label}`, () => {
    withRepo({ [NEW]: body }, (repo) => {
      assertListed(repo)
    })
  })
}

const NEEDS_SCOPE = {
  'a filter on an id only': write("select('id').eq('id', id)"),
  'organization_id in an update': write("update({ organization_id: orgId }).eq('id', id)"),
  'an inserted object with a spread': write('insert({ ...rest, organization_id: orgId })'),
  'an inserted object with a computed name': write(
    'insert({ organization_id: orgId, [role]: id })',
  ),
  'an upsert on another column': write(
    "upsert({ id, organization_id: orgId }, { onConflict: 'id' })",
  ),
  'an upsert on another column and an organisation filter': write(
    "upsert({ id, organization_id: orgId }, { onConflict: 'id' }).eq('organization_id', orgId)",
  ),
  'an upsert whose conflict columns are a variable': write(
    'upsert({ id, organization_id: orgId }, { onConflict: organization_id })',
  ),
  'an upsert without options': write('upsert({ id, organization_id: orgId })'),
  'an upsert on a column whose name only contains organization_id': write(
    "upsert({ id, organization_id: orgId }, { onConflict: 'old_organization_id' })",
  ),
  'an upsert that does not ignore duplicates': write(
    "upsert({ id, organization_id: orgId }, { onConflict: 'id', ignoreDuplicates: false })",
  ),
  'an upsert whose options have a spread': write(
    'upsert({ id, organization_id: orgId }, { ignoreDuplicates: true, ...rest })',
  ),
  'an organisation filter on an embed only': write(
    "select('id, quiz_sessions(id)').eq('quiz_sessions.organization_id', orgId)",
  ),
}

for (const [label, body] of Object.entries(NEEDS_SCOPE)) {
  // GROUP: missing-scope-accepted, update-value-counts, hidden-name-accepted, embed-filter-counts,
  // upsert-options-not-checked, upsert-scoped-by-a-filter, upsert-duplicates-value-not-read,
  // upsert-conflict-name-contained, filter-after-a-written-row-counts,
  // upsert-conflict-in-a-variable-accepted
  test(`refuses, with no scope on the list, a query with ${label}`, () => {
    withRepo({ [NEW]: body }, (repo) => {
      accept(repo)
      assertRefused(repo, NEW)
    })
  })
}

// GROUP: needless-scope-accepted
test('refuses a scope on a query that passes without one', () => {
  withRepo({ [NEW]: `${IMPORT}${byOrg('a')}` }, (repo) => {
    accept(repo, [[['users'], 'checked row listSessions']])
    assertRefused(repo, NEW)
  })
})

// GROUP: unknown-scope-accepted
test('refuses a scope that the guard does not know', () => {
  withRepo({ [NEW]: `${IMPORT}${byId('find')}` }, (repo) => {
    accept(repo, [[['find'], 'checked by hand']])
    assertRefused(repo, NEW)
  })
})

// GROUP: scope-on-no-query-accepted
test('refuses a scope on a line that is no query', () => {
  withRepo({ [RECOVERY]: authCall }, (repo) => {
    accept(repo, [[['deleteUser'], 'sign-in']])
    assertRefused(repo, RECOVERY)
  })
})

const upsert = (value, options) => write(`upsert({ id, organization_id: ${value} }, ${options})`)
const UPSERT = upsert('orgId', "{ onConflict: 'id', ignoreDuplicates: true }")

test('refuses a listed upsert whose organisation value changed', () => {
  refusedAfter(NEW, UPSERT, upsert('role', "{ onConflict: 'id', ignoreDuplicates: true }"))
})

test('refuses a listed upsert whose options changed', () => {
  refusedAfter(NEW, UPSERT, upsert('orgId', "{ onConflict: 'email', ignoreDuplicates: true }"))
})

// ---------------------------------------------------------------- each scope is proved

const helperFile = (body, call = "scoped(adminClient.from('users').select('id'), org)") =>
  `${IMPORT}function audit(q: unknown) {}
function scoped(q: any, org: string, flag?: boolean) {
${body}
}
export function load(org: string) {
  return ${call}
}
`
const HELPER_SCOPE = [[['load', 'users'], 'helper scoped']]
const FILTERS_FIRST = `  let b = q.eq('organization_id', org)
  if (flag) b = b.eq('id', org)
  return b`

test('accepts scope helper when the query is an argument of a function that filters first', () => {
  withRepo({ [NEW]: helperFile(FILTERS_FIRST) }, (repo) => {
    assertListed(repo, HELPER_SCOPE)
  })
})

// GROUP: helper-of-one-expression-refused
test('accepts scope helper when the body of the function is one filtered expression', () => {
  const body = `${IMPORT}const scoped = (q: any, org: string) => q.eq('organization_id', org)
export const load = (org: string) => scoped(adminClient.from('users').select('id'), org)
`
  withRepo({ [NEW]: body }, (repo) => {
    assertListed(repo, HELPER_SCOPE)
  })
})

const BAD_HELPERS = {
  'the query is not an argument of the helper': helperFile(
    FILTERS_FIRST,
    "org ? adminClient.from('users').select('id') : scoped(null, org)",
  ),
  'the filter stands under a condition': helperFile(`  if (flag) {
    q.eq('organization_id', org)
  }
  return null`),
  'the helper returns before the filter': helperFile(`  if (flag) return null
  return q.eq('organization_id', org)`),
  'the helper uses the query a second time': helperFile(`  const b = q.eq('organization_id', org)
  audit(q)
  return b`),
  'the first filter is on another column': helperFile("  return q.eq('id', org)"),
  'the first filter is not eq': helperFile("  return q.neq('organization_id', org)"),
}

for (const [label, body] of Object.entries(BAD_HELPERS)) {
  // GROUP: helper-not-proved, helper-second-use-accepted, helper-filter-not-first,
  // helper-filter-on-another-column-accepted, helper-filter-other-than-eq-accepted
  test(`refuses scope helper when ${label}`, () => {
    withRepo({ [NEW]: body }, (repo) => {
      accept(repo, HELPER_SCOPE)
      assertRefused(repo, NEW)
    })
  })
}

for (const command of ['insert', 'upsert']) {
  const body = `${helperFile(FILTERS_FIRST, `scoped(adminClient.from('users').${command}({ id: org }), org)`)}
${byId('find')}`

  // GROUP: helper-scope-for-an-insert, helper-scope-for-an-upsert
  test(`refuses scope helper for an ${command}`, () => {
    withRepo({ [NEW]: body }, (repo) => {
      accept(repo, [...HELPER_SCOPE, [['find'], 'checked row listSessions']])
      assert.match(assertRefused(repo, NEW).out, /no argument of a function that filters it first/)
    })
  })

  // GROUP: helper-scope-for-an-insert, helper-scope-for-an-upsert
  test(`refuses scope checked row when the function has only an ${command} in a helper`, () => {
    withRepo({ [NEW]: body }, (repo) => {
      accept(repo, [...HELPER_SCOPE, [['find'], 'checked row load']])
      assert.match(assertRefused(repo, NEW).out, /no checked query in load/)
    })
  })
}

const rows = `${IMPORT}${byOrg('checked')}${byId('unchecked')}${byId('find')}`
const rowScopes = (scope) => [
  [['unchecked'], 'checked row checked'],
  [['find'], scope],
]

test('accepts scope checked row when the named function has a checked query', () => {
  withRepo({ [NEW]: rows }, (repo) => {
    assertListed(repo, rowScopes('checked row checked, listSessions'))
  })
})

// GROUP: checked-row-not-proved
test('refuses scope checked row when a named function has no checked query', () => {
  withRepo({ [NEW]: rows }, (repo) => {
    accept(repo, rowScopes('checked row checked, unchecked'))
    assertRefused(repo, NEW)
  })
})

const WRITTEN_ROWS = {
  'an insert': 'insert({ organization_id: orgId })',
  'an insert with a filter after it':
    "insert({ organization_id: orgId }).eq('organization_id', orgId)",
  'an upsert': 'upsert({ organization_id: orgId }, { ignoreDuplicates: true })',
  'an upsert with a filter after it':
    "upsert({ organization_id: orgId }, { ignoreDuplicates: true }).eq('organization_id', orgId)",
}

for (const [label, call] of Object.entries(WRITTEN_ROWS)) {
  // GROUP: checked-row-by-a-written-row-accepted, filter-after-a-written-row-counts
  test(`refuses scope checked row when the organisation stands only in ${label}`, () => {
    withRepo({ [NEW]: `${write(call)}${byId('find')}` }, (repo) => {
      accept(repo, [[['find'], 'checked row save']])
      assert.match(assertRefused(repo, NEW).out, /no checked query in save/)
    })
  })
}

// GROUP: checked-row-in-two-files-accepted
test('refuses scope checked row when two files on the list have a function of that name', () => {
  withRepo({ [NEW]: rows }, (repo) => {
    const scopes = rowScopes('checked row checked')
    assertListed(repo, scopes)
    repo.write('apps/web/lib/other.ts', `${IMPORT}${byOrg('checked')}`)
    accept(repo, scopes)
    assertRefused(repo, NEW)
  })
})

const reference = (table) => `${IMPORT}${byId('find', table)}`
const REFERENCE = [[['find'], 'reference table']]

test('accepts scope reference table for courses', () => {
  withRepo({ [NEW]: reference('courses') }, (repo) => {
    assertListed(repo, REFERENCE)
  })
})

const courses = (call, declarations = '') => `${IMPORT}${declarations}
export const find = (id: string, columns: string) => adminClient.from('courses').${call}
`

test('accepts scope reference table for a constant list with an embed of a reference table', () => {
  const body = courses('select(COLS)', "const COLS = 'id, easa_subjects!inner(id)'")
  withRepo({ [NEW]: body }, (repo) => {
    assertListed(repo, REFERENCE)
  })
})

const BAD_REFERENCES = {
  'an update': courses("update({ name: '' }).eq('id', id)"),
  'an embed of another table': courses("select('id, users(id)')"),
  'a column list that the guard cannot read': courses('select(columns)'),
  'a condition with one side that the guard cannot read': courses("select(id ? 'id' : columns)"),
  'a column list in a variable that is no constant': courses('select(COLS)', "let COLS = 'id'"),
  'a template with one part that the guard cannot read': courses(
    `select(\`\${COLS}, \${columns}\`)`,
    "const COLS = 'id'",
  ),
}

for (const [label, body] of Object.entries(BAD_REFERENCES)) {
  // GROUP: reference-table-write-accepted, reference-table-unreadable-list-accepted,
  // reference-table-embed-ignored, condition-with-one-readable-side-accepted,
  // changed-variable-accepted, template-with-one-readable-part-accepted
  test(`refuses scope reference table for ${label}`, () => {
    withRepo({ [NEW]: body }, (repo) => {
      accept(repo, REFERENCE)
      assertRefused(repo, NEW)
    })
  })
}

// GROUP: reference-table-not-on-the-constant
test('refuses scope reference table for user_consents', () => {
  withRepo({ [NEW]: reference('user_consents') }, (repo) => {
    accept(repo, REFERENCE)
    assertRefused(repo, NEW)
  })
})

// GROUP: reference-table-with-organisation-accepted
test('refuses scope reference table when the schema gives the table an organisation', () => {
  const types = typesSource({ courses: ['organization_id'] })
  withRepo({ [NEW]: reference('courses'), [TYPES]: types }, (repo) => {
    accept(repo, REFERENCE)
    assertRefused(repo, NEW)
  })
})

const SIGN_IN_SCOPE = [[['find'], 'sign-in']]

test('accepts scope sign-in in a sign-in account file', () => {
  withRepo({ [RECOVERY]: `${IMPORT}${byId('find')}` }, (repo) => {
    assertListed(repo, SIGN_IN_SCOPE)
  })
})

// GROUP: sign-in-scope-for-any-table
test('refuses scope sign-in for another table than users', () => {
  withRepo({ [RECOVERY]: `${IMPORT}${byId('find', 'quiz_sessions')}` }, (repo) => {
    accept(repo, SIGN_IN_SCOPE)
    assertRefused(repo, RECOVERY)
  })
})

// GROUP: sign-in-scope-in-any-file
test('refuses scope sign-in in a sign-in account file outside lib/auth', () => {
  withRepo({ [SIGN_IN[0]]: `${IMPORT}${byId('find')}` }, (repo) => {
    accept(repo, SIGN_IN_SCOPE)
    assertRefused(repo, SIGN_IN[0])
  })
})

// GROUP: sign-in-scope-in-any-file
test('refuses scope sign-in in a sixth file', () => {
  withRepo({ [NEW]: `${IMPORT}${byId('find')}` }, (repo) => {
    accept(repo, SIGN_IN_SCOPE)
    assertRefused(repo, NEW)
  })
})

const signIn = (
  call,
) => `${IMPORT}export const find = (id: string) => adminClient.from('users').${call}
`

test('accepts scope sign-in for an update with a filter on the id', () => {
  withRepo({ [RECOVERY]: signIn("update({ email: '' }).eq('id', id)") }, (repo) => {
    assertListed(repo, SIGN_IN_SCOPE)
  })
})

const BAD_SIGN_IN = {
  'an insert': 'insert({ id })',
  'an upsert with a filter on the id': "upsert({ id }).eq('id', id)",
  'a delete with a filter on the id': "delete().eq('id', id)",
  'an update without a filter on the id': "update({ email: '' }).eq('email', id)",
  'a select with an embed': "select('id, quiz_sessions(id)').eq('id', id)",
  'an update that reads an embed':
    "update({ email: '' }).eq('id', id).select('id, quiz_sessions(id)')",
  'a select with a column list that the guard cannot read': 'select(String(id))',
}

for (const [label, call] of Object.entries(BAD_SIGN_IN)) {
  // GROUP: sign-in-scope-for-any-command, sign-in-update-without-an-id-accepted,
  // sign-in-delete-accepted, sign-in-embed-accepted, sign-in-unreadable-list-accepted
  test(`refuses scope sign-in for ${label}`, () => {
    withRepo({ [RECOVERY]: signIn(call) }, (repo) => {
      accept(repo, SIGN_IN_SCOPE)
      assertRefused(repo, RECOVERY)
    })
  })
}
