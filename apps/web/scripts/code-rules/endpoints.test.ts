// @vitest-environment node
// R-AUTH-02, R-AUTH-03, R-ENTRY-01, R-ENTRY-02: the role check of admin and staff functions, the read
// path of data handlers, and the identity calls keep their known form.
// Work is a call of `from`, `rpc` or `auth.admin`. A guard is an awaited `requireAdmin`,
// `requireStaff` or `guardRouteRequest`. `endpoint-analysis.ts` finds what a function does first.
// The test follows a call of a named function, of a function in `cache()` or `React.cache()`, and of a
// function written in an object literal, and work in a function that a call gets by its plain name or
// inline. Another way to reach a function is not covered, such as another wrapper, a cast, `new`, a
// call of a short property of an object (`helpers.read()` with `{ read }`), a callback given as a
// property (`queries.read`) or by its name inside an object, or a callback by its name in `Array.from`.
// Not covered either:
// - the callers of UNGUARDED_HELPERS. A review looks at them when the list changes;
// - an area beside `app/app`, an action in a `_` folder of `app/app` or directly in `app/app`, and a
//   query file with a new prefix, such as `lib/queries/<role>-*`;
// - the staff guard in a branch of admin code, a component that another component renders, an exported
//   name or spread that stands for an object, a call at the top level of a file, a labelled block;
// - the role in `api/invigilation/attempt-notes` (its database function checks it);
// - an identity call by a method that is taken out of its object, or of a client with a cast type;
// - tests, and folders named `test-support` or `integration-support`;
// - a caller that goes on after a helper returned before its guard, or returned from the `catch` of
//   its guard, and a page that goes on after `gateStaff` took a service failure;
// - `gateStaff` in staff code outside a page;
// - an `auth.admin` call through a variable that holds `auth`, or through one declared outside the
//   function;
// - an exported class or destructured name;
// - `db['from']`, a guard in a default value or in an optional call, a `finally` that returns, and an
//   endpoint in a `.js` or `.jsx` file;
// - in a data handler: the order of the input check, an answer that another file or Next builds,
//   a header that changes after the answer is built, `Response['json']`,
//   an answer class with another local name;
// - the target of a redirect of a gate;
// - `packages/db`.
import { beforeAll, describe, expect, it } from 'vitest'
import { NO_STORE } from '@/lib/auth/guard-route-request'
import {
  actionFormProblems,
  appFiles,
  createAppProgram,
  EndpointReader,
  type Guard,
  isActionFile,
  pluginSuppressions,
} from './endpoint-analysis'

/**
 * The role checks that each area folder of `apps/web/app/app` accepts. An empty list: each signed-in
 * user. A new role has its own guard function: add it to `GUARDS` and give its folder that guard here.
 */
const AREA_GUARDS: Record<string, readonly Guard[]> = {
  admin: ['requireAdmin'],
  docs: ['requireAdmin'],
  invigilation: ['requireStaff', 'requireAdmin'],
  dashboard: [],
  'exam-running': [],
  'internal-exam': [],
  progress: [],
  quiz: [],
  reports: [],
  settings: [],
  'vfr-rt': [],
  'vfr-rt-exam': [],
}

const areaOf = (path: string) => /^apps\/web\/app\/app\/([^/]+)\//.exec(path)?.[1]

function guardsOf(path: string): readonly Guard[] {
  if (path.startsWith('apps/web/lib/queries/admin-')) return ['requireAdmin']
  return AREA_GUARDS[areaOf(path) ?? ''] ?? []
}

const ROUTE = /^apps\/web\/app\/.*\broute\.tsx?$/
const NO_DATA_HANDLER = /^apps\/web\/app\/(auth|api\/version)\//

// Only a helper whose every caller checks the role first may stand here. A new name needs that proof
// in the pull request.
const REPORT_HELPERS = 'apps/web/lib/queries/admin-report-helpers.ts'
const ADMIN = 'apps/web/app/app/admin'
const UNGUARDED_HELPERS = [
  `${REPORT_HELPERS}:fetchAdminSessionForReport`,
  `${REPORT_HELPERS}:fetchSessionAnswerRows`,
  `${REPORT_HELPERS}:fetchPageAnswerRows`,
  `${REPORT_HELPERS}:fetchPageQuestions`,
  `${REPORT_HELPERS}:fetchAdminReportCorrectOptionsMap`,
  `${REPORT_HELPERS}:fetchAdminReportAnswerKeyMap`,
  `${ADMIN}/exam-config/actions/exam-config-readiness.ts:checkEnableReadiness`,
  `${ADMIN}/internal-exams/actions/sitting-code-guard.ts:checkSittingCode`,
  `${ADMIN}/internal-exams/sittings/people-lookup.ts:readUserNames`,
  `${ADMIN}/internal-exams/sittings/people-queries.ts:candidateIds`,
  `${ADMIN}/questions/actions/insert-question.ts:insertQuestion`,
  `${ADMIN}/students/login-instructions-recipient.ts:getLoginInstructionsRecipient`,
  `${ADMIN}/students/actions/deliver-login-instructions.ts:issueAndEmailSetPasswordLink`,
  `${ADMIN}/students/actions/create-student-profile.ts:insertStudentProfile`,
  `${ADMIN}/students/actions/set-user-courses.ts:setUserCourses`,
  `${ADMIN}/students/actions/set-user-identity.ts:setUserIdentity`,
  `${ADMIN}/students/actions/toggle-student-status-mutations.ts:banAgain`,
  `${ADMIN}/students/actions/toggle-student-status-mutations.ts:deactivateStudent`,
  `${ADMIN}/students/actions/toggle-student-status-mutations.ts:reactivateStudent`,
  `${ADMIN}/syllabus/actions/check-live-parent.ts:checkLiveParent`,
  `${ADMIN}/syllabus/actions/check-live-parent.ts:updateLiveRow`,
]

// A handler that gives data of other people needs a role check, in the handler or in its database
// function. Name that check in the pull request that adds the handler.
const DATA_HANDLERS = [
  'apps/web/app/api/internal-exam/entry-status/route.ts',
  'apps/web/app/api/internal-exam/session-status/route.ts',
  'apps/web/app/api/invigilation/attempt-notes/route.ts',
  'apps/web/app/api/quiz/comments/route.ts',
  'apps/web/app/api/quiz/session-answer/route.ts',
  'apps/web/app/api/quiz/topics/route.ts',
]

/** One line for each call. */
const IDENTITY_CALLS = [
  'apps/web/app/app/_hooks/use-sign-out.ts getSession',
  'apps/web/app/app/quiz/session/_utils/classify-failure.ts getUser',
  'apps/web/app/app/settings/gdpr-actions.ts getUser',
  'apps/web/app/app/settings/password-actions.ts getUser',
  'apps/web/app/auth/callback/route.ts getUser',
  'apps/web/app/auth/login-complete/route.ts getUser',
  'apps/web/app/auth/reset-password/actions.ts getUser',
  'apps/web/lib/auth/require-admin.ts getUser',
]

// ---- Controls: small files that stand in the program beside the app ----

type Control = [name: string, path: string, text: string, problems: string[]]

const CONTROLS = '__controls__'
const IMPORTS = `
import { adminClient as db } from '@repo/db/admin'
import * as React from 'react'
import { cache } from 'react'
import { z } from 'zod'
import { unstable_rethrow } from 'next/navigation'
import { requireAdmin } from '@/lib/auth/require-admin'
import { requireStaff } from '@/lib/auth/require-staff'
import { gateStaff } from '@/app/app/invigilation/staff-or-load-failure'
`
const READ = "await db.from('users').select('id')"
const GUARD = 'await requireAdmin()'
const WORK_FIRST = ['run work before a role check']

let controlCount = 0
const controlPath = (dir: string, file = 'x.ts') =>
  `apps/web/${dir}/${CONTROLS}/${controlCount++}/${file}`

const LIST_USERS = `async function listUsers() { ${READ} }\n`

/** A file of the admin area without `'use server'`. */
const adminFile = (name: string, text: string, problems: string[]): Control => [
  name,
  controlPath('app/app/admin'),
  `${IMPORTS}${text}`,
  problems,
]

/** A special file of the staff area without a guard. */
const staffFile = (name: string, file: string): Control => [
  name,
  controlPath('app/app/invigilation', file),
  'export default async function Page() { return null }',
  ['default no role check'],
]

/** An admin action `run` with this body, after the code in `before`. */
const action = (name: string, body: string, problems: string[], before = ''): Control => [
  name,
  controlPath('app/app/admin'),
  `'use server'\n${IMPORTS}${before}\nexport async function run(flag: boolean) { ${body} }`,
  problems,
]

const DEFAULT_HELPER = `apps/web/app/app/admin/${CONTROLS}-default-helper.ts`

const ROLE_CONTROLS: Control[] = [
  [
    'a default export with a read',
    DEFAULT_HELPER,
    `${IMPORTS}export default async () => { ${READ} }`,
    ['default work before a role check'],
  ],
  action(
    'work in a helper that is a default export',
    `await read(); ${GUARD}`,
    WORK_FIRST,
    `import read from '@/app/app/admin/${CONTROLS}-default-helper'`,
  ),
  action(
    'a guard in a wrapper that is not cache',
    `await check(); ${READ}`,
    WORK_FIRST,
    `const wrap = <T>(fn: T) => fn\nconst check = wrap(async () => { ${GUARD} })`,
  ),
  [
    'an admin page that shows no function',
    controlPath('app/app/admin', 'page.tsx'),
    'declare function makePage(): () => null\nexport default makePage()',
    ['default no role check'],
  ],
  action('no guard', 'return 1', ['run no role check']),
  action('a guard after work', `${READ}; ${GUARD}`, WORK_FIRST),
  action('a guard only inside an if', `if (flag) { ${GUARD} } ${READ}`, WORK_FIRST),
  action('a guard in one case', `switch (flag) { case true: ${GUARD} } ${READ}`, WORK_FIRST),
  action(
    'a guard in another case',
    `switch (flag) { case true: ${GUARD}; break; default: ${READ} }`,
    WORK_FIRST,
  ),
  action('a guard after &&', `flag && (${GUARD}); ${READ}`, WORK_FIRST),
  action('a guard after ||', `flag || (${GUARD}); ${READ}`, WORK_FIRST),
  action('a guard after ??', `flag ?? (${GUARD}); ${READ}`, WORK_FIRST),
  action('a guard after ?', `flag ? ${GUARD} : 0; ${READ}`, WORK_FIRST),
  action('a guard in a loop', `while (flag) { ${GUARD} } ${READ}`, WORK_FIRST),
  action('a guard in a callback', `[1].map(async () => { ${GUARD} }); ${READ}`, WORK_FIRST),
  action('a guard in a catch', `try { flag } catch { ${GUARD} } ${READ}`, WORK_FIRST),
  action('a guard without await', `requireAdmin(); ${READ}`, WORK_FIRST),
  action('a guard in Promise.all', `await Promise.all([requireAdmin(), 1]); ${READ}`, WORK_FIRST),
  action(
    'a guard in a try whose catch goes on',
    `try { ${GUARD} } catch (e) { console.error(e) } ${READ}`,
    WORK_FIRST,
  ),
  action('a guard after &&=', `let a: unknown = flag; a &&= ${GUARD}; ${READ}`, WORK_FIRST),
  action('a guard after ||=', `let a: unknown = flag; a ||= ${GUARD}; ${READ}`, WORK_FIRST),
  action('a guard after ??=', `let a: unknown = flag; a ??= ${GUARD}; ${READ}`, WORK_FIRST),
  action(
    'a guard in a try whose catch can return',
    `try { ${GUARD} } catch (e) { if (flag) return; throw e } ${READ}`,
    WORK_FIRST,
  ),
  action(
    'work in a try whose catch goes on',
    `try { ${READ} } catch (e) { console.error(e) } ${GUARD}`,
    WORK_FIRST,
  ),
  action(
    'a guard in a try whose catch rethrows a redirect and goes on',
    `try { ${GUARD} } catch (e) { unstable_rethrow(e) } ${READ}`,
    WORK_FIRST,
  ),
  action(
    'the catch of the page gate in another file',
    `try { ${GUARD} } catch (e) { if (!(e instanceof LoadFailure)) throw e } ${READ}`,
    WORK_FIRST,
    'class LoadFailure extends Error {}',
  ),
  action('a guard in a try with an empty catch', `try { ${GUARD} } catch {} ${READ}`, WORK_FIRST),
  action(
    'work in a helper that calls itself',
    `await read(1); ${GUARD}`,
    WORK_FIRST,
    `async function read(n: number): Promise<void> { await read(n - 1); ${READ} }`,
  ),
  action('work in the catch', `try { ${GUARD} } catch (e) { ${READ}; throw e }`, WORK_FIRST),
  action('work in the finally', `try { ${GUARD} } finally { ${READ} }`, WORK_FIRST),
  action('the staff guard', `await requireStaff(); ${READ}`, ['run requireStaff']),
  action(
    'work in a helper that it calls first',
    `await read(); ${GUARD}`,
    WORK_FIRST,
    `async function read() { ${READ} }`,
  ),
  action(
    'work in an overloaded helper',
    `await read(1); ${GUARD}`,
    WORK_FIRST,
    `async function read(a: number): Promise<void>
     async function read(a: unknown): Promise<void> { ${READ} }`,
  ),
  action(
    'work in a cached helper',
    `await read(); ${GUARD}`,
    WORK_FIRST,
    `const read = cache(async () => { ${READ} })`,
  ),
  action(
    'work in a helper in React.cache()',
    `await read(); ${GUARD}`,
    WORK_FIRST,
    `const read = React.cache(async () => { ${READ} })`,
  ),
  action(
    'work in a callback that is passed by name',
    `[1].map(read); ${GUARD}`,
    WORK_FIRST,
    `async function read() { ${READ} }`,
  ),
  action(
    'work in a helper that is a property of an object',
    `await helpers.read(); ${GUARD}`,
    WORK_FIRST,
    `const helpers = { read: async () => { ${READ} } }`,
  ),
  action('a read in a callback', `[1].map(async () => { ${READ} }); ${GUARD}`, WORK_FIRST),
  action('a sign-in admin call', `await db.auth.admin.deleteUser(''); ${GUARD}`, WORK_FIRST),
  action(
    'a client with a cast type',
    `await (db as unknown as Client).rpc('x'); ${GUARD}`,
    WORK_FIRST,
    'type Client = { rpc: (name: string) => Promise<void> }',
  ),
  action('a guard name in a comment', `/* ${GUARD} */ return 1`, ['run no role check']),
  [
    'another function with the name of the guard',
    controlPath('app/app/admin'),
    `'use server'\nasync function requireAdmin() {}\nexport async function run() { ${GUARD} }`,
    ['run no role check'],
  ],
  [
    'an exported helper with a read',
    controlPath('app/app/admin'),
    `${IMPORTS}export const run = async () => { ${READ} }`,
    WORK_FIRST,
  ],
  [
    'an exported default arrow with a read',
    controlPath('app/app/admin'),
    `${IMPORTS}export default async () => { ${READ} }`,
    ['default work before a role check'],
  ],
  adminFile(
    'an export in a wrapper that is not cache',
    `const wrap = <T>(fn: T) => fn\nexport const run = wrap(async () => { ${READ} })`,
    WORK_FIRST,
  ),
  adminFile(
    'an exported query in React.cache()',
    `export const run = React.cache(async () => { ${READ} })`,
    WORK_FIRST,
  ),
  adminFile(
    'the staff guard in an exported React.cache()',
    `export const run = React.cache(async () => { await requireStaff(); ${READ} })`,
    ['run requireStaff'],
  ),
  adminFile(
    'an exported object with a read',
    `export const run = { list: async () => { ${READ} } }`,
    WORK_FIRST,
  ),
  adminFile(
    'an exported object with the short name of a reading function',
    `${LIST_USERS}export const run = { listUsers }`,
    WORK_FIRST,
  ),
  adminFile(
    'an exported object with the name of a reading function',
    `${LIST_USERS}export const run = { list: listUsers }`,
    WORK_FIRST,
  ),
  adminFile(
    'a default object with the name of a reading function',
    `${LIST_USERS}export default { listUsers }`,
    ['default work before a role check'],
  ),
  [
    'an admin query with the staff guard',
    `apps/web/lib/queries/admin-${CONTROLS}.ts`,
    `${IMPORTS}export async function run() { await requireStaff(); ${READ} }`,
    ['run requireStaff'],
  ],
  [
    'an admin page without a guard',
    controlPath('app/app/admin', 'page.tsx'),
    'export default async function Page() { return null }',
    ['default no role check'],
  ],
  [
    'an admin page in a .ts file without a guard',
    controlPath('app/app/admin', 'page.ts'),
    'export default async function Page() { return null }',
    ['default no role check'],
  ],
  [
    'an admin page in a folder scripts without a guard',
    controlPath('app/app/admin', 'scripts/page.tsx'),
    'export default async function Page() { return null }',
    ['default no role check'],
  ],
  [
    'an admin page with the staff guard',
    controlPath('app/app/admin', 'page.tsx'),
    `${IMPORTS}export default async function Page() { await requireStaff(); return null }`,
    ['default requireStaff'],
  ],
  staffFile('a staff page without a guard', 'page.tsx'),
  staffFile('a staff layout without a guard', 'layout.tsx'),
  staffFile('a staff template without a guard', 'template.tsx'),
  staffFile('a staff default page without a guard', 'default.tsx'),

  action('a guard in a try with a finally', `try { ${GUARD} } finally { flag } ${READ}`, []),
  action('a guard before work', `${GUARD}; ${READ}`, []),
  action(
    'a guard in the first helper',
    `await check(); ${READ}`,
    [],
    `async function check() { ${GUARD} }`,
  ),
  action(
    'a returned helper with a guard',
    'return check()',
    [],
    `async function check() { ${GUARD} }`,
  ),
  action(
    'a guard in cache()',
    `await check(); ${READ}`,
    [],
    `const check = cache(async () => { ${GUARD} })`,
  ),
  action('a guard in brackets', `await (requireAdmin()); ${READ}`, []),
  action(
    'built-in from() before the guard',
    `Array.from('a'); Buffer.from('a'); ${GUARD}; ${READ}`,
    [],
  ),
  action(
    'a guard in a try whose catch rethrows a redirect and returns',
    `try { ${GUARD} } catch (e) { unstable_rethrow(e)\n console.error(e)\n return } ${READ}`,
    [],
  ),
  adminFile(
    'a guard in an exported React.cache()',
    `export const run = React.cache(async () => { ${GUARD}; ${READ} })`,
    [],
  ),
  adminFile('an exported constant', "export const run = { name: 'a', sizes: [1, 2] }", []),
  adminFile('an exported schema', 'export const run = z.object({ id: z.uuid() })', []),
  action(
    'a guard in a try that always throws',
    `try { ${GUARD} } catch (e) { console.error(e); throw e } ${READ}`,
    [],
  ),
  [
    'a branch with its own guard in a helper',
    controlPath('app/app/admin'),
    `${IMPORTS}export async function run(a: boolean) { if (a) { ${GUARD}; ${READ} } }`,
    [],
  ],
  ['a helper without work', controlPath('app/app/admin'), 'export function run() { return 1 }', []],
  [
    'the page gate on a staff page',
    controlPath('app/app/invigilation', 'page.tsx'),
    `${IMPORTS}export default async function Page() { await gateStaff(); return null }`,
    [],
  ],
  [
    'the staff guard in a staff action',
    controlPath('app/app/invigilation'),
    `'use server'\n${IMPORTS}export async function run() { await requireStaff(); ${READ} }`,
    [],
  ],
]

const formControl = (name: string, text: string, problems: string[]): Control => [
  name,
  controlPath('app/app/admin'),
  text,
  problems,
]
const BAD_EXPORT = 'export that is no async function'

const FORM_CONTROLS: Control[] = [
  formControl('an arrow function', "'use server'\nexport const a = async () => {}", [BAD_EXPORT]),
  formControl('a function without async', "'use server'\nexport function a() {}", [BAD_EXPORT]),
  formControl(
    'a re-export',
    "'use server'\nexport { requireAdmin } from '@/lib/auth/require-admin'",
    [BAD_EXPORT],
  ),
  formControl('a default value', "'use server'\nconst a = 1\nexport default a", [BAD_EXPORT]),
  formControl('an inline action', "export function a() { return async () => { 'use server' } }", [
    "inline 'use server'",
  ]),
  formControl(
    'async functions and types',
    "'use server'\nexport type A = 1\nexport interface B { a: A }\nexport async function a() {}",
    [],
  ),
  formControl('no action', 'export const a = 1', []),
]

const HANDLER = `
import { createServerSupabaseClient } from '@repo/db/server'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { guardRouteRequest, NO_STORE } from '@/lib/auth/guard-route-request'
const OTHER = { 'Cache-Control': 'public' }
export async function GET() {
  const supabase = await createServerSupabaseClient()
  const guard = await guardRouteRequest(supabase, await cookies())
  if (!guard.ok) return guard.response
  const { data } = await supabase.from('users').select('id')
  return Response.json(data, { status: 200, headers: NO_STORE })
}
`
const RESULT_LINE = '  if (!guard.ok) return guard.response\n'
const ANSWER = 'Response.json(data, { status: 200, headers: NO_STORE })'
const NO_HEADERS = ['answer without NO_STORE']

/** The good handler with `from` replaced by `to`. */
const handler = (name: string, from: string, to: string, problems: string[]): Control => [
  name,
  controlPath('app/api', 'route.ts'),
  HANDLER.replace(from, to),
  problems,
]

const HANDLER_CONTROLS: Control[] = [
  handler('the fixed read path', '', '', []),
  handler(
    'work before the guard',
    '  const guard',
    "  await supabase.rpc('record_login')\n  const guard",
    ['GET does not call the guard first'],
  ),
  handler('a guard without await', 'await guardRouteRequest', 'guardRouteRequest', [
    'GET does not call the guard first',
    'GET does not use the result of the guard',
  ]),
  handler('a guard whose result is not used', RESULT_LINE, '', [
    'GET does not use the result of the guard',
  ]),
  handler(
    'a refusal that is returned late',
    RESULT_LINE,
    `  await supabase.from('users').select('id')\n${RESULT_LINE}`,
    ['GET does not use the result of the guard'],
  ),
  handler('an answer without headers', ANSWER, 'Response.json(data)', NO_HEADERS),
  handler(
    'an answer with a status only',
    ANSWER,
    'Response.json(data, { status: 200 })',
    NO_HEADERS,
  ),
  handler('headers of another constant', 'headers: NO_STORE', 'headers: OTHER', NO_HEADERS),
  handler(
    'a spread after the headers',
    'headers: NO_STORE',
    'headers: NO_STORE, ...{}',
    NO_HEADERS,
  ),
  handler('the constant under another key', 'headers: NO_STORE', 'other: NO_STORE', NO_HEADERS),
  handler('answer options from a variable', ANSWER, 'Response.json(data, OTHER)', NO_HEADERS),
  handler('a new Response without headers', ANSWER, "new Response('')", NO_HEADERS),
  handler('a NextResponse without headers', ANSWER, 'NextResponse.json(data)', NO_HEADERS),
  handler('a new NextResponse without headers', ANSWER, "new NextResponse('')", NO_HEADERS),
  handler('a static handler', 'const OTHER', "export const dynamic = 'force-static'\nconst OTHER", [
    'force-static',
  ]),
  handler('a cross-origin header', "'Cache-Control'", "'Access-Control-Allow-Origin'", [
    'cross-origin header',
  ]),
]

const IDENTITY_IMPORT = "import { createServerSupabaseClient } from '@repo/db/server'\n"
const IDENTITY_CONTROLS: Control[] = [
  [
    'a client with another name, two times',
    controlPath('lib'),
    `${IDENTITY_IMPORT}const db = await createServerSupabaseClient()
     await db.auth.getUser(); await db.auth.getUser(); await db.auth.getSession()`,
    ['getUser', 'getUser', 'getSession'],
  ],
  [
    'a method of the app with the same name',
    controlPath('lib'),
    'export const supabase = { auth: { getUser: () => 1 } }\nsupabase.auth.getUser()',
    [],
  ],
]

// ---- The program ----

let files: ReturnType<typeof appFiles>
let reader: EndpointReader
let app: ReturnType<typeof readApp>

beforeAll(() => {
  const controls = [ROLE_CONTROLS, FORM_CONTROLS, HANDLER_CONTROLS, IDENTITY_CONTROLS].flat()
  const program = createAppProgram(
    Object.fromEntries(controls.map(([, path, text]) => [path, text])),
  )
  files = appFiles(program)
  reader = new EndpointReader(program)
  app = readApp()
}, 60_000)

type SourceFile = Parameters<typeof actionFormProblems>[0]

/** The real app files whose path passes `test`, with their path. */
const filesWhere = (test: (path: string) => boolean): [path: string, file: SourceFile][] =>
  [...files].filter(([path]) => !path.includes(CONTROLS) && test(path))

/** What the checks find in the real app. */
function readApp() {
  const all = filesWhere(() => true)
  const roleFiles = filesWhere((path) => guardsOf(path).length > 0)
  const handlers = filesWhere((path) => ROUTE.test(path) && !NO_DATA_HANDLER.test(path))
  return {
    areas: new Set(all.map(([path]) => areaOf(path)).filter((area) => area && !/^_/.test(area))),
    actionFiles: all.filter(([, file]) => isActionFile(file)).map(([path]) => path),
    formProblems: all.flatMap(([, file]) => actionFormProblems(file)),
    roleProblems: roleFiles.flatMap(([path, file]) => reader.roleProblems(file, guardsOf(path))),
    actions: roleFiles
      .filter(([, file]) => isActionFile(file))
      .flatMap(([, file]) => [...reader.exportsOf(file).values()].filter((fn) => fn !== undefined)),
    handlers: handlers.map(([path]) => path),
    handlerProblems: handlers.flatMap(([, file]) => reader.handlerProblems(file)),
    identityCalls: all.flatMap(([, file]) => reader.identityCalls(file)),
  }
}

/** What `read` finds in a control file, without the path. */
function problemsOf(path: string, read: (file: SourceFile) => string[]): string[] {
  const file = files.get(path)
  if (!file) throw new Error(`${path} is not in the program`)
  return read(file).map((problem) => problem.slice(path.length + 1))
}

describe('server action files', () => {
  it('export async functions only, and no action stands inside another file', () => {
    expect(app.formProblems).toEqual([])
  })

  it.each(FORM_CONTROLS)('are read with %s', (_name, path, _text, problems) => {
    expect(problemsOf(path, actionFormProblems)).toEqual(problems)
  })
})

describe('role check of the areas', () => {
  it('is set for each area folder', () => {
    expect([...app.areas].sort()).toEqual(Object.keys(AREA_GUARDS).sort())
  })

  it('comes before the first work, except in the known helpers', () => {
    expect(app.roleProblems.sort()).toEqual(
      UNGUARDED_HELPERS.map((name) => `${name} work before a role check`).sort(),
    )
  })

  it('has no server action among the known helpers', () => {
    const helperFiles = UNGUARDED_HELPERS.map((name) => name.split(':')[0])
    expect(app.actionFiles.filter((path) => helperFiles.includes(path))).toEqual([])
  })

  it('is read in every action', () => {
    expect(app.actions.length).toBeGreaterThanOrEqual(48)
  })

  it.each(ROLE_CONTROLS)('is read with %s', (_name, path, _text, problems) => {
    expect(problemsOf(path, (file) => reader.roleProblems(file, guardsOf(path)))).toEqual(problems)
  })
})

describe('data handlers', () => {
  it('use the fixed read path', () => {
    expect(app.handlerProblems).toEqual([])
  })

  it('are the known files', () => {
    expect(app.handlers.sort()).toEqual(DATA_HANDLERS)
  })

  it('send answers that no cache keeps', () => {
    expect(NO_STORE).toEqual({ 'Cache-Control': 'private, no-store' })
  })

  it.each(HANDLER_CONTROLS)('are read with %s', (_name, path, _text, problems) => {
    expect(problemsOf(path, (file) => reader.handlerProblems(file))).toEqual(problems)
  })
})

describe('route handlers with the lint plugin switched off', () => {
  it('are one sign-in route', () => {
    const found = [...files]
      .filter(([path]) => ROUTE.test(path))
      .map(([path, file]) => [path, pluginSuppressions(file.text)])
      .filter(([, count]) => count !== 0)
    expect(found).toEqual([['apps/web/app/auth/consent-refresh/route.ts', 1]])
  })

  it.each([
    ['one line', '// biome-ignore lint/plugin: reason', 1],
    ['a file', '// biome-ignore-all lint/plugin: reason', 1],
    ['a range', '// biome-ignore-start lint/plugin: reason', 1],
    ['every lint rule', '// biome-ignore lint: reason', 1],
    ['a value in brackets', '// biome-ignore lint(x): reason', 1],
    ['a second category', '// biome-ignore lint/style/useConst lint/plugin: reason', 1],
    ['two lines', '// biome-ignore lint/plugin: a\n// biome-ignore lint/plugin: b', 2],
    ['no space', '// biome-ignorelint/plugin: reason', 1],
    ['no space, a file', '// biome-ignore-alllint/plugin: reason', 1],
    ['a range and its end', '// biome-ignore-start lint: a\n// biome-ignore-end lint: a', 1],
    ['another rule', '// biome-ignore lint/style/useConst: lint/plugin', 0],
  ])('are read with %s', (_name, text, count) => {
    expect(pluginSuppressions(text)).toBe(count)
  })
})

describe('identity calls of the sign-in service', () => {
  it('stand in the known files only', () => {
    expect(app.identityCalls.sort()).toEqual(IDENTITY_CALLS)
  })

  it.each(IDENTITY_CONTROLS)('are read with %s', (_name, path, _text, problems) => {
    expect(problemsOf(path, (file) => reader.identityCalls(file))).toEqual(problems)
  })
})
