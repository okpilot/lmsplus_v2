// @vitest-environment node
// R-ENTRY-04, R-ENTRY-05, R-ENTRY-06: the server code of `apps/web` looks at each database error, asks
// for the changed rows, keeps raw error text inside, and passes a redirect on.
// Server code: the app files that no `'use client'` file imports, directly or through another file. An
// import of a server action or of a type does not count. `result-analysis.ts` reads the code by type.
// 1. A response is a value with `error` (null or an object with `message`) and `data` or `count`. The
//    test reports one that is awaited, or stands in a variable, a parameter or a part of a list, when
//    nothing reads its `error`, returns it, throws it, gives it to a call or puts it in a literal.
// 2. The test reports an awaited `.update(` or `.delete(` without `.select(`.
// 3. The test reports `.message`, `.details`, `.hint`, `.stack` or `.toString()` of an error inside a
//    `return`, the body of an arrow function or the address of a redirect. In a server action or a
//    `route.ts` it reports a whole error too, and a whole response in a `return` of an exported
//    function. The raw argument of a known function, the key of a table, a comparison and a condition
//    may get the text.
// 4. The test reports a `catch` that gets a redirect or a not-found signal and does not start with
//    `unstable_rethrow(<its error>)`. The same for `.catch(<inline function>)` on a call. The one
//    exception is `gateStaff`. A function that a call gets by its plain name counts as called.
// Another form is not covered:
// - browser code;
// - 1: `Promise.allSettled`; a query that nobody awaits; a response that stays in an object or a list
//   (`all.users.data`); an answer without `data` and `count`, such as `signOut()`; what the code does
//   with an error that it reads or passes on; a variable that gets a second answer, when the code reads
//   the error of one of them; an answer that can be `null` or `undefined`; an `error` that a
//   destructuring takes and no code reads (Biome `noUnusedVariables` reports an unused name);
// - 2: a client with a hand-written type; `.upsert(`; a write inside `Promise.all`; a write inside a
//   database function; an `.update(` or `.delete(` that ends in a call which changes the type of
//   `data`, such as `.single()`, `.maybeSingle()`, `.csv()`, `.returns()` or `.overrideTypes()`; a
//   write that an `async` function returns without `await`. A review checks if a write must change a
//   row, and if the code checks the rows;
// - 3: text that goes through a variable or a template before the `return`; a caught value of the type
//   `unknown`; `throw new Error(error.message)` in a query helper; `String(error)`, a template with
//   the error and `JSON.stringify(error)` outside a server action and a `route.ts`;
//   `searchParams.set('error', error.message)`; a whole response in a call that gives no `Response`,
//   such as `JSON.stringify(r)`; a read by a key (`error['message']`, `r['error']`); a whole error by
//   an index (`errors[0]`); a whole error that a call gives; whole answers that a call such as
//   `Promise.all` takes, or that a variable holds as a list or an object; an answer that can be `null`
//   or `undefined`; `redirect` through another variable. A review checks that each unexpected error is
//   logged or thrown;
// - 4: `.catch(` on a variable or with a named function; `.then(ok, onError)`; a signal inside
//   `Promise.allSettled`; a promise that comes in as a parameter; `cookies()` and similar calls;
//   `redirect`, `permanentRedirect` or `notFound` through another variable (`const go = redirect`).
// No server file had one of these forms on 2026-12-26, and each needs more code in the reader:
// - in 1, a variable that gets a second answer, and an answer that can be `null` or `undefined`;
// - in 2, a call that changes the type of `data`, and a returned write without `await`;
// - in 3, a read by a key or an index, a whole error that a call gives, and whole answers in a call or
//   in a variable;
// - in 3 and 4, `redirect`, `permanentRedirect` or `notFound` through another variable.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { examConfigWriteError } from '@/app/app/admin/exam-config/actions/exam-config-in-use'
import { sittingFailure } from '@/app/app/admin/internal-exams/sittings/actions/sitting-action-result'
import { writeFailure } from '@/app/app/admin/syllabus/actions/check-live-parent'
import { noteFailure } from '@/app/app/invigilation/actions/note-action-result'
import { blockedFlag } from '@/app/app/quiz/actions/_blocked-start'
import { mapProgressRpcError } from '@/app/app/quiz/actions/progress-error-messages'
import { toAnswerSaveResult, toProgressResult } from '@/app/app/quiz/actions/quiz-progress-helpers'
import { mapResumeRpcError } from '@/app/app/quiz/actions/resume-error-messages'
import { ownIdentityError } from '@/lib/identity/own-identity'
import { matchRpcError } from '@/lib/rpc-error-match'
import { appFiles, createAppProgram } from './endpoint-analysis'
import { type KnownFunction, ResultReader, serverFiles } from './result-analysis'

const ACTIONS = 'apps/web/app/app/quiz/actions'
const INTERNAL_EXAMS = 'apps/web/app/app/admin/internal-exams'

/** Known fault, open in #2307: no log line when the sign-in service fails; the person goes to the sign-in page. */
const OPEN_PLACES = [
  'apps/web/app/auth/login-complete/route.ts:GET does not look at the error of a response',
]

// ---- Functions that may get raw error text ----

const RAW = 'zz raw text'

/** Exported functions that make a fixed text of it. Each has a call with a raw text as its raw argument. */
const TEXT_MAKERS: [fn: KnownFunction, call: () => unknown][] = [
  [['matchRpcError', 'apps/web/lib/rpc-error-match.ts', 0], () => matchRpcError(RAW, { a: 'b' })],
  [
    ['ownIdentityError', 'apps/web/lib/identity/own-identity.ts', 0],
    () => ownIdentityError(RAW, 'wait'),
  ],
  [
    ['examConfigWriteError', 'apps/web/app/app/admin/exam-config/actions/exam-config-in-use.ts', 0],
    () => examConfigWriteError(RAW, 'failed'),
  ],
  [
    ['sittingFailure', `${INTERNAL_EXAMS}/sittings/actions/sitting-action-result.ts`, 0],
    () => sittingFailure(RAW, 'failed'),
  ],
  [
    ['noteFailure', 'apps/web/app/app/invigilation/actions/note-action-result.ts', 0],
    () => noteFailure(RAW, {}, 'failed'),
  ],
  [
    ['writeFailure', 'apps/web/app/app/admin/syllabus/actions/check-live-parent.ts', 1],
    () => writeFailure({ fn: 'f', op: 'insert', entity: 'topic', duplicate: 'twice' }, RAW),
  ],
  [['blockedFlag', `${ACTIONS}/_blocked-start.ts`, 0], () => blockedFlag(RAW)],
  [
    ['mapProgressRpcError', `${ACTIONS}/progress-error-messages.ts`, 0],
    () => mapProgressRpcError(RAW, 'failed'),
  ],
  [['mapResumeRpcError', `${ACTIONS}/resume-error-messages.ts`, 0], () => mapResumeRpcError(RAW)],
  [
    ['toProgressResult', `${ACTIONS}/quiz-progress-helpers.ts`, 0],
    () => toProgressResult({ message: RAW }, 'save'),
  ],
  [
    ['toAnswerSaveResult', `${ACTIONS}/quiz-progress-helpers.ts`, 1],
    () => toAnswerSaveResult(null, { message: RAW }, 'save'),
  ],
]

/** The same, not exported. The test file beside each one checks the answer of its exported caller. */
const PRIVATE_TEXT_MAKERS: KnownFunction[] = [
  ['mapRpcError', `${INTERNAL_EXAMS}/actions/void-code.ts`, 0],
  ['mapRpcError', 'apps/web/app/app/internal-exam/actions/start-internal-exam.ts', 0],
  ['mapRpcError', 'apps/web/app/app/vfr-rt-exam/actions/start.ts', 0],
]

/** Functions that only log it, not exported. The test file beside each one checks its exported caller. */
const LOGGERS: KnownFunction[] = [
  ['readFailure', `${INTERNAL_EXAMS}/sittings/people-queries.ts`, 1],
  ['failed', 'apps/web/lib/queries/quiz-report-questions.ts', 1],
  ['fail', 'apps/web/lib/queries/load-quiz-session-state.ts', 1],
]

const SAFE_FUNCTIONS = [...TEXT_MAKERS.map(([fn]) => fn), ...PRIVATE_TEXT_MAKERS, ...LOGGERS]

const ACTIVE_SESSION =
  'apps/web/app/app/internal-exam/actions/get-active-internal-exam-session.ts:getActiveInternalExamSession'

const HARMLESS_RETURNS = [
  // `loadOrgId` and `loadActiveRows` log the database error and give an `Error` with our own text.
  `${ACTIVE_SESSION} returns orgId.message`,
  `${ACTIVE_SESSION} returns rows.message`,
  // A list inside `sendChunk` for its log lines. Its answer holds `send_failed`.
  'apps/web/lib/email/resend.ts:sendChunk returns e.message',
]

// ---- Controls: small files that stand in the program beside the app ----

type Control = [name: string, path: string, text: string, problems: string[]]

const CONTROLS = '__controls__'
const IMPORTS = `
import { adminClient as db } from '@repo/db/admin'
import { notFound, permanentRedirect, redirect, unstable_rethrow } from 'next/navigation'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth/require-admin'
import { requireAuthUser } from '@/lib/auth/require-auth-user'
import { requireStaff } from '@/lib/auth/require-staff'
import { sittingFailure } from '@/app/app/admin/internal-exams/sittings/actions/sitting-action-result'
import { matchRpcError } from '@/lib/rpc-error-match'
type Rows = { data: string[]; error: { message: string } | null }
declare function helper(): Promise<Rows>
const TEXTS: Record<string, string> = {}
`

let controlCount = 0
const controlPath = (file = 'x.ts') => `apps/web/lib/${CONTROLS}/${controlCount++}/${file}`

/** A helper `run` with this body, after the code in `before`. */
const code = (name: string, body: string, problems: string[], before = ''): Control => [
  name,
  controlPath(),
  `${IMPORTS}${before}\nexport async function run() { ${body} }`,
  problems.map((problem) => `run ${problem}`),
]

const inFile = (file: string, first: string, control: Control): Control => [
  `${control[0]} in ${file}`,
  controlPath(file),
  `${first}${control[2]}`,
  control[3],
]

const QUERY = "db.from('users').select('id')"
const UNREAD = ['does not look at the error of a response']

const RESPONSE_CONTROLS: Control[] = [
  code('a dropped response', `await ${QUERY}`, UNREAD),
  code('data only', `const { data } = await ${QUERY}; return data`, UNREAD),
  code('data only, in brackets', `return (await ${QUERY}).data`, UNREAD),
  code(
    'data only of a sign-in call',
    'const { data } = await db.auth.getUser(); return data',
    UNREAD,
  ),
  code('data only of our own helper', 'const { data } = await helper(); return data', UNREAD),
  code(
    'data only out of Promise.all',
    `const [{ data }, b] = await Promise.all([${QUERY}, helper()]); return [data, b.data]`,
    [...UNREAD, ...UNREAD],
  ),
  code('a variable without a read of the error', `const r = await ${QUERY}; return r.data`, UNREAD),
  code('data only of a variable', `const r = await ${QUERY}; const { data } = r; return data`, [
    ...UNREAD,
    ...UNREAD,
  ]),
  code('data only in a callback', `return ${QUERY}.then(({ data }) => data)`, UNREAD),
  code(
    'data only in a loop',
    'for (const r of await Promise.all([helper()])) console.log(r.data)',
    UNREAD,
  ),
  code('data only of a cast response', 'return ((await helper()) as Rows).data', UNREAD),
  code('data only of a checked type', 'return ((await helper()) satisfies Rows).data', UNREAD),
  code('data only after !', 'return (await helper())!.data', UNREAD),
  code(
    'count only of our own helper',
    'const { count } = await total(); return count',
    UNREAD,
    'declare function total(): Promise<{ count: number; error: { message: string } | null }>',
  ),
  code('data only after an assignment', `let r; r = await ${QUERY}; return r.data`, UNREAD),
  code(
    'data only after a test of the response',
    `const r = await ${QUERY}; if (!r) return null; return r.data`,
    UNREAD,
  ),
  code(
    'data only of a variable in an assigned list',
    'let r: Rows; [r] = await Promise.all([helper()]); return r.data',
    UNREAD,
  ),
  code('data only by a key', `const r = await ${QUERY}; return r['data']`, UNREAD),
  code('data only in an assignment', `let data; ({ data } = await ${QUERY}); return data`, UNREAD),
  code(
    'data only of one of two responses',
    `const { data } = Math.random() ? await ${QUERY} : await helper(); return data`,
    [...UNREAD, ...UNREAD],
  ),
  code('data only after &&', `const r = await ${QUERY}; return r && r.data`, UNREAD),
  code(
    'data only of a variable that gets its own value',
    'let r = await helper(); r = r ?? (await helper()); return r.data',
    [...UNREAD, ...UNREAD],
  ),
  code(
    'the error after an assignment',
    `let r; r = await ${QUERY}; if (r.error) throw r.error`,
    [],
  ),
  code('the error by a key', `const r = await ${QUERY}; if (r['error']) throw r`, []),
  code(
    'the error of one of two responses',
    `const r = Math.random() ? await ${QUERY} : await helper(); if (r.error) throw r.error`,
    [],
  ),
  code(
    'the error in an assignment',
    `let data, error; ({ data, error } = await ${QUERY}); return [data, error]`,
    [],
  ),
  code('a response as the body of an arrow function', `return async () => await ${QUERY}`, []),
  code('the error', `const { error } = await ${QUERY}; if (error) throw error`, []),
  code('the error under another name', `const { error: e } = await ${QUERY}; if (e) throw e`, []),
  code('a variable with a read of the error', `const r = await ${QUERY}; if (r.error) throw r`, []),
  code('a returned response', `return await ${QUERY}`, []),
  code('a returned variable', `const r = await ${QUERY}; return r`, []),
  code('a response in a returned object', `const r = await ${QUERY}; return { r }`, []),
  code('a response that another function gets', `const r = await ${QUERY}; console.log(r)`, []),
  code('a schema check', 'const r = z.string().safeParse(1); return r.data', []),
  code('a returned cast response', 'return (await helper()) as Rows', []),
  code('a returned response of a checked type', 'return (await helper()) satisfies Rows', []),
  code('a returned response after !', 'return (await helper())!', []),
  code('a response as a condition', 'return (await helper()) ? 1 : 2', UNREAD),
  code('a spread response', `const r = await ${QUERY}; return { ...r }`, []),
  code('a thrown response', 'throw await helper()', []),
  code('the error by a key of the awaited response', "return (await helper())['error']", []),
  code(
    'data only of a variable that stands in an assigned object',
    'let r = await helper(); ({ a: r } = { a: await helper() }); return r.data',
    UNREAD,
  ),
]

const BLIND = ['does not ask for the changed rows']
const UPDATE = "db.from('users').update({ full_name: 'a' }).eq('id', 'a')"
const DELETE = "db.from('quiz_drafts').delete().eq('id', 'a')"

const WRITE_CONTROLS: Control[] = [
  code('an update', `const { error } = await ${UPDATE}; return error`, BLIND),
  code('a delete', `const { error } = await ${DELETE}; return error`, BLIND),
  code(
    'a write in a variable',
    `const q = ${DELETE}; const { error } = await q; return error`,
    BLIND,
  ),
  code('a write after .not()', `return await ${UPDATE}.not('id', 'is', null)`, BLIND),
  code('an update with .select()', `return await ${UPDATE}.select('id')`, []),
  code(
    'a delete with .select() in a later line',
    `const q = ${DELETE}\nreturn await q.select('id')`,
    [],
  ),
  code('a delete of a Map', "await new Map([['a', 1]]).delete('a')", []),
  code('an insert', "return await db.from('quiz_drafts').insert([])", []),
]

const READ = `const { data, error } = await ${QUERY};`
const WHOLE_RESPONSE = ['returns a whole response']
const wholeError = code('a whole error', `${READ} return { data, error }`, ['returns error'])

const ERROR_CONTROLS: Control[] = [
  code('the message', `${READ} if (error) return { error: error.message }`, [
    'returns error.message',
  ]),
  code('the details', `${READ} if (error) return error.details`, ['returns error.details']),
  code('the hint', `${READ} if (error) return error.hint`, ['returns error.hint']),
  code('the message in a template', `${READ} if (error) return \`No: \${error.message}\``, [
    'returns error.message',
  ]),
  code('the message in an arrow function', '[new Error()].map((e) => e.message)', [
    'returns e.message',
  ]),
  code(
    'the message of a schema check',
    'const r = z.string().safeParse(1); if (r.error) return r.error.message',
    ['returns r.error.message'],
  ),
  code(
    'the message in a function that is not known',
    `${READ} if (error) return show(error.message)`,
    ['returns error.message'],
    'const show = (text: string) => text',
  ),
  code(
    'the message in a function with a known name in another file',
    `${READ} if (error) return mapRpcError(error.message)`,
    ['returns error.message'],
    'function mapRpcError(text: string) { return text }',
  ),
  code(
    'the message as the other text of a known function',
    `${READ} if (error) return sittingFailure(error.message, error.message)`,
    ['returns error.message'],
  ),
  code('the stack', `${READ} if (error) return error.stack`, ['returns error.stack']),
  code('the error as a string', `${READ} if (error) return error.toString()`, [
    'returns error.toString()',
  ]),
  ...['redirect', 'permanentRedirect', 'NextResponse.redirect'].map((call) =>
    code(`the message in ${call}()`, `${READ} if (error) ${call}(\`/?e=\${error.message}\`)`, [
      'returns error.message',
    ]),
  ),
  code(
    'the message in a returned redirect()',
    `${READ} if (error) return redirect(error.message)`,
    ['returns error.message'],
  ),
  ...[
    `return await ${QUERY}`,
    `const q = ${QUERY}; return q`,
    `const r = await ${QUERY}; return r`,
    `const r = await ${QUERY}; return { r }`,
    'return helper()',
  ].map((body) => inFile('x.ts', "'use server'\n", code(body, body, WHOLE_RESPONSE))),
  ...['Response.json(r)', 'NextResponse.json(r)', 'json(r)'].map((answer) =>
    inFile(
      'route.ts',
      '',
      code(
        answer,
        `const r = await helper(); return ${answer}`,
        WHOLE_RESPONSE,
        'const json = (data: unknown) => Response.json(data)',
      ),
    ),
  ),
  inFile(
    'x.ts',
    "'use server'\n",
    code(
      'a response in a helper that is not exported',
      'return (await read()).data',
      [],
      'async function read() { return await helper() }',
    ),
  ),
  inFile(
    'x.ts',
    "'use server'\n",
    code(
      'a response that another function gets',
      'const r = await helper(); return Boolean(r)',
      [],
    ),
  ),
  inFile(
    'x.ts',
    "'use server'\n",
    code('a part of a response', "const r = await helper(); return [r.data, r['data']]", []),
  ),
  code('a response in a helper', `return await ${QUERY}`, []),
  [
    'a response as the body of an exported arrow function',
    controlPath(),
    `'use server'\n${IMPORTS}export const run = async () => helper()`,
    ['run returns a whole response'],
  ],
  inFile(
    'x.ts',
    "'use server'\n",
    code(
      'a whole response out of an object',
      'const all = { r: await helper() }; return all.r',
      WHOLE_RESPONSE,
    ),
  ),
  inFile('x.ts', "'use server'\n", wholeError),
  inFile('route.ts', '', wholeError),
  inFile(
    'x.ts',
    "'use server'\n",
    code('a spread error', `${READ} return { ...error }`, ['returns error']),
  ),
  ['a whole error in a helper', wholeError[1], wholeError[2], []],
  code(
    'the message in a known function',
    `${READ} if (error) return matchRpcError(error.message, TEXTS)`,
    [],
  ),
  code('the message as a key', `${READ} if (error) return TEXTS[error.message]`, []),
  code('the message in a comparison', `${READ} return error?.message === 'a' ? 1 : 2`, []),
  inFile('x.ts', "'use server'\n", code('a condition', `${READ} return error ? 1 : 2`, [])),
  inFile('x.ts', "'use server'\n", code('a negation', `${READ} return { ok: !error }`, [])),
  code('the message in an inequality', `${READ} return error?.message !== 'a'`, []),
  code(
    'the message in a function body that returns nothing',
    `${READ} return () => { console.error(error?.message) }`,
    [],
  ),
  inFile(
    'x.ts',
    "'use server'\n",
    code('a whole error under another key', `${READ} return { cause: error }`, ['returns error']),
  ),
  code(
    'the text of our own schema',
    'const r = z.string().safeParse(1); if (r.error) return r.error.issues[0]?.message',
    [],
  ),
]

const SWALLOWED = ['catches a redirect without unstable_rethrow first']
const tryWith = (call: string) => `try { ${call} } catch (e) { console.error(e) }`

const CATCH_CONTROLS: Control[] = [
  ...[
    "redirect('/')",
    "permanentRedirect('/')",
    'notFound()',
    'await requireAdmin()',
    'await requireStaff()',
    'await requireAuthUser()',
  ].map((call) => code(call, tryWith(call), SWALLOWED)),
  code('a catch without a name', 'try { await requireAdmin() } catch { return 1 }', SWALLOWED),
  code(
    'unstable_rethrow as the second statement',
    'try { await requireAdmin() } catch (e) { console.error(e); unstable_rethrow(e) }',
    SWALLOWED,
  ),
  code(
    'unstable_rethrow of another value',
    'const other = 1; try { await requireAdmin() } catch (e) { unstable_rethrow(other); throw e }',
    SWALLOWED,
  ),
  code(
    'a guard two calls deep',
    tryWith('await first()'),
    SWALLOWED,
    'const first = () => second()\nasync function second() { await requireAdmin() }',
  ),
  code(
    'a guard by its name in a callback',
    'try { await Promise.all([1].map(guarded)) } catch { return 1 }',
    SWALLOWED,
    'const guarded = async () => { await requireAdmin() }',
  ),
  code('.catch() on a call', 'await requireAdmin().catch(() => null)', SWALLOWED),
  code(
    'the catch of the page gate in another file',
    'try { await requireStaff() } catch (e) { if (!(e instanceof LoadFailure)) throw e }',
    SWALLOWED,
    'class LoadFailure extends Error {}',
  ),
  code(
    'unstable_rethrow first',
    'try { await requireAdmin() } catch (e) { unstable_rethrow(e)\n return 1 }',
    [],
  ),
  code(
    '.catch() with unstable_rethrow first',
    'await requireAdmin().catch((e) => { unstable_rethrow(e)\n return null })',
    [],
  ),
  code('a redirect answer', tryWith("NextResponse.redirect('/')"), []),
  code('a try without a signal', tryWith('await helper()'), []),
  code(
    'a try with a function that calls itself',
    tryWith('again(1)'),
    [],
    'function again(n: number): void { if (n > 0) again(n - 1) }',
  ),
  code(
    'another function with the name redirect',
    tryWith('go.redirect()'),
    [],
    'const go = { redirect() {} }',
  ),
]

// They stand in a folder that exists, because an import of another folder is not found.
const BROWSER = `apps/web/lib/${CONTROLS}-`
const BROWSER_FILES: Record<string, string> = {
  'client.tsx': `'use client'
    import { direct } from './${CONTROLS}-direct'
    import type { Shape } from './${CONTROLS}-shape'
    import { type Size } from './${CONTROLS}-size'
    import { type Color, dye } from './${CONTROLS}-color'
    import './${CONTROLS}-effect'
    export { type Unit } from './${CONTROLS}-unit'
    export * from './${CONTROLS}-star'
    import { act } from './${CONTROLS}-action'
    export const load = (shape: Shape, size: Size, color: Color) => [shape, size, color, dye, direct, act, import('./${CONTROLS}-lazy')]`,
  'direct.ts': `export { indirect as direct } from './${CONTROLS}-indirect'`,
  'indirect.ts': 'export const indirect = 1',
  'lazy.ts': 'export const lazy = 1',
  'shape.ts': 'export type Shape = 1',
  'size.ts': 'export type Size = 1',
  'unit.ts': 'export type Unit = 1',
  'color.ts': 'export type Color = 1; export const dye = 1',
  'effect.ts': 'export const effect = 1',
  'star.ts': 'export const star = 1',
  'action.ts': `'use server'
    import { deep } from './${CONTROLS}-deep'
    export async function act() { return deep }`,
  'deep.ts': 'export const deep = 1',
}

// ---- The program ----

type Files = ReturnType<typeof serverFiles>
type SourceFile = Files extends Map<string, infer File> ? File : never

let files: Files
let reader: ResultReader
let app: ReturnType<typeof readApp>

beforeAll(() => {
  const controls = [RESPONSE_CONTROLS, WRITE_CONTROLS, ERROR_CONTROLS, CATCH_CONTROLS].flat()
  const browser = Object.entries(BROWSER_FILES).map(([name, text]) => [`${BROWSER}${name}`, text])
  const program = createAppProgram(
    Object.fromEntries([...controls.map(([, path, text]) => [path, text]), ...browser]),
  )
  files = serverFiles(program, appFiles(program))
  reader = new ResultReader(program, SAFE_FUNCTIONS)
  app = readApp()
}, 60_000)

/** What the checks find in the real server code. */
function readApp() {
  const real = [...files].filter(([path]) => !path.includes(CONTROLS)).map(([, file]) => file)
  const sum = (count: (file: SourceFile) => number) =>
    real.reduce((total, file) => total + count(file), 0)
  return {
    responses: sum(reader.countResponses),
    uncheckedResponses: real.flatMap((file) => reader.uncheckedResponses(file)),
    writes: sum(reader.countWrites),
    blindWrites: real.flatMap((file) => reader.blindWrites(file)),
    rawErrors: real.flatMap((file) => reader.rawErrors(file)),
    safeFunctions: [...reader.usedFunctions],
    catches: sum(reader.countCatches),
    swallowedSignals: real.flatMap((file) => reader.swallowedSignals(file)),
  }
}

/** What `read` finds in a control file, without the path. */
function problemsOf(path: string, read: (file: SourceFile) => string[]): string[] {
  const file = files.get(path)
  if (!file) throw new Error(`${path} is not among the server files`)
  return read(file).map((problem) => problem.slice(path.length + 1))
}

describe('server code', () => {
  it('leaves out what the browser gets', () => {
    const found = [...files.keys()].filter((path) => path.startsWith(BROWSER)).sort()
    expect(found).toEqual(
      ['action', 'deep', 'shape', 'size', 'unit'].map((name) => `${BROWSER}${name}.ts`),
    )
  })
})

describe('database errors', () => {
  it('are looked at, except in the known open place', () => {
    expect(app.uncheckedResponses.sort()).toEqual(OPEN_PLACES)
  })

  it('are read in the whole app', () => {
    expect(app.responses).toBeGreaterThanOrEqual(300)
  })

  it.each(RESPONSE_CONTROLS)('are read with %s', (_name, path, _text, problems) => {
    expect(problemsOf(path, (file) => reader.uncheckedResponses(file))).toEqual(problems)
  })
})

describe('updates and deletes', () => {
  it('ask for the changed rows', () => {
    expect(app.blindWrites).toEqual([])
  })

  it('are read in the whole app', () => {
    expect(app.writes).toBeGreaterThanOrEqual(15)
  })

  it.each(WRITE_CONTROLS)('are read with %s', (_name, path, _text, problems) => {
    expect(problemsOf(path, (file) => reader.blindWrites(file))).toEqual(problems)
  })
})

describe('raw error text', () => {
  it('stays on the server', () => {
    expect(app.rawErrors.sort()).toEqual([...HARMLESS_RETURNS].sort())
  })

  it('goes to each known function', () => {
    expect(app.safeFunctions.map(String).sort()).toEqual(SAFE_FUNCTIONS.map(String).sort())
  })

  it.each(TEXT_MAKERS)('is not in the answer of %s', (_fn, call) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(JSON.stringify([call()])).not.toContain(RAW)
  })

  it.each(ERROR_CONTROLS)('is read with %s', (_name, path, _text, problems) => {
    expect(problemsOf(path, (file) => reader.rawErrors(file))).toEqual(problems)
  })
})

describe('redirects in a catch', () => {
  it('go on', () => {
    expect(app.swallowedSignals).toEqual([])
  })

  it('are read in the whole app', () => {
    expect(app.catches).toBeGreaterThanOrEqual(12)
  })

  it.each(CATCH_CONTROLS)('are read with %s', (_name, path, _text, problems) => {
    expect(problemsOf(path, (file) => reader.swallowedSignals(file))).toEqual(problems)
  })
})
