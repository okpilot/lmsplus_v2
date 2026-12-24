// Run: node --test .claude/hooks/check-privileged-queries.test.mjs
//
// #2303 PR 3a, C1 to C7: the client is followed, its queries are on the exact list, and each query
// without an organisation filter has a proved reason.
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

// ---------------------------------------------------------------- C1: follow the client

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

// ---------------------------------------------------------------- C2: every other use fails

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
  'an array': `${IMPORT}export const clients = [adminClient]\n`,
  'a return value': `${IMPORT}export function client() {
  return adminClient
}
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
  test(`refuses the client in ${label}, whatever the list holds`, () => {
    withRepo({ [NEW]: body }, (repo) => {
      accept(repo)
      assertRefused(repo, NEW)
    })
  })
}

// ---------------------------------------------------------------- C3: from or auth

test('refuses a database function call on the client, whatever the list holds', () => {
  withRepo({ [NEW]: `${IMPORT}export const a = () => adminClient.rpc('do_it')\n` }, (repo) => {
    accept(repo)
    assertRefused(repo, NEW)
  })
})

const authCall = `${IMPORT}export const remove = (id: string) => adminClient.auth.admin.deleteUser(id)
`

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

test('refuses a sign-in service call in a sixth file, whatever the list holds', () => {
  withRepo({ [NEW]: authCall }, (repo) => {
    accept(repo)
    assertRefused(repo, NEW)
  })
})

// ---------------------------------------------------------------- C4: the exact list

// CONTROL: red
// GROUP: check-privileged-queries-always-passes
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

const LISTED = `${IMPORT}${byId('find')}`
const FIND_SCOPE = [[['find'], 'checked row listSessions']]

test('refuses a listed query whose filter value changed', () => {
  refusedAfter(NEW, LISTED, `${IMPORT}${byId('find', 'users', 'other')}`, FIND_SCOPE)
})

test('refuses a listed query whose organisation filter was removed', () => {
  refusedAfter(BASE, baseSource, baseSource.replace(".eq('organization_id', organizationId)", ''))
})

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

test('refuses a changed filter that is added to a query held in a variable', () => {
  refusedAfter(NEW, withAdded('id'), withAdded('other'))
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

// ---------------------------------------------------------------- C6: who needs a scope

const write = (call) => `${IMPORT}export function save(orgId: string, id: string, role: string) {
  const rest = { id }
  return adminClient.from('users').${call}
}
`

const NO_SCOPE_NEEDED = {
  'an organisation filter in its own chain': write("select('id').eq('organization_id', orgId)"),
  'an insert with a literal organization_id': write('insert({ id, organization_id: orgId })'),
  'an upsert with a literal organization_id': write(
    "upsert({ id, organization_id: orgId }, { onConflict: 'id' })",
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
  'an organisation filter on an embed only': write(
    "select('id, quiz_sessions(id)').eq('quiz_sessions.organization_id', orgId)",
  ),
}

for (const [label, body] of Object.entries(NEEDS_SCOPE)) {
  test(`refuses, with no scope on the list, a query with ${label}`, () => {
    withRepo({ [NEW]: body }, (repo) => {
      accept(repo)
      assertRefused(repo, NEW)
    })
  })
}

test('refuses a scope on a query that passes without one', () => {
  withRepo({ [NEW]: `${IMPORT}${byOrg('a')}` }, (repo) => {
    accept(repo, [[['users'], 'checked row listSessions']])
    assertRefused(repo, NEW)
  })
})

const upsert = (value, options) => write(`upsert({ id, organization_id: ${value} }, ${options})`)
const UPSERT = upsert('orgId', "{ onConflict: 'id', ignoreDuplicates: true }")

test('refuses a listed upsert whose organisation value changed', () => {
  refusedAfter(NEW, UPSERT, upsert('role', "{ onConflict: 'id', ignoreDuplicates: true }"))
})

test('refuses a listed upsert whose options changed', () => {
  refusedAfter(NEW, UPSERT, upsert('orgId', "{ onConflict: 'id' }"))
})

// ---------------------------------------------------------------- C7: each scope is proved

const helperFile = (body, call = "scoped(adminClient.from('users').select('id'), org)") =>
  `${IMPORT}declare function audit(q: unknown): void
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

const BAD_HELPERS = {
  'the query is not an argument of the helper': helperFile(
    FILTERS_FIRST,
    "[adminClient.from('users').select('id'), scoped(null, org)]",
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
}

for (const [label, body] of Object.entries(BAD_HELPERS)) {
  test(`refuses scope helper when ${label}`, () => {
    withRepo({ [NEW]: body }, (repo) => {
      accept(repo, HELPER_SCOPE)
      assertRefused(repo, NEW)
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

test('refuses scope checked row when a named function has no checked query', () => {
  withRepo({ [NEW]: rows }, (repo) => {
    accept(repo, rowScopes('checked row checked, unchecked'))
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

test('refuses scope reference table for user_consents', () => {
  withRepo({ [NEW]: reference('user_consents') }, (repo) => {
    accept(repo, REFERENCE)
    assertRefused(repo, NEW)
  })
})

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

test('refuses scope sign-in in a sixth file', () => {
  withRepo({ [NEW]: `${IMPORT}${byId('find')}` }, (repo) => {
    accept(repo, SIGN_IN_SCOPE)
    assertRefused(repo, NEW)
  })
})
