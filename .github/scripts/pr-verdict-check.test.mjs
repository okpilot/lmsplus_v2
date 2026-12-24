// Tests for pr-verdict-check.mjs. No network I/O — fetch is stubbed, also in spawned runs.
// Run: node --test .github/scripts/pr-verdict-check.test.mjs

import '../../.claude/hooks/git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SCRIPT = fileURLToPath(new URL('./pr-verdict-check.mjs', import.meta.url))
// Loaded inside each test, so each test reports its own failure.
const load = () => import('./pr-verdict-check.mjs')

const HEAD = 'headsha1'
const MARKER = '<!-- claude-review-verdict -->'
const CLEAN_INDEX =
  'patch "a.ts" (modified) → .pr-head/files/1.patch\n' +
  'fetched "b.bin" → .pr-head/files/1\n' +
  'deleted "c.bin"\n' +
  'complete\n'
const REQUIRED = 'Unread files: none'
const CLEAN_TEXT = `No findings.\n${REQUIRED}`

function review(text = CLEAN_TEXT, overrides = {}) {
  return {
    user: { login: 'github-actions[bot]' },
    commit_id: HEAD,
    state: 'COMMENTED',
    body: `${MARKER}\n${text}`,
    ...overrides,
  }
}

async function problemOf(reviews, index = CLEAN_INDEX) {
  const { verdictProblem } = await load()
  return verdictProblem({ reviews, headSha: HEAD, index })
}

function assertReason(problem, part = '', label = '') {
  assert.equal(typeof problem, 'string', `expected a reason ${label}, got ${problem}`)
  assert.ok(problem.length > 0 && problem.includes(part), `${label}: ${problem}`)
}

// ---------------------------------------------------------------- verdictProblem

test('a head commit with no verdict is a problem', async () => {
  assertReason(await problemOf([]))
})

test('a verdict that requests changes or is dismissed passes whatever it says', async () => {
  for (const state of ['CHANGES_REQUESTED', 'DISMISSED']) {
    for (const text of ['Unread files: docs/database.md', CLEAN_TEXT]) {
      const verdict = review(text, { state })
      assert.equal(await problemOf([verdict], null), null, `${state}: ${text}`)
      assert.equal(await problemOf([verdict], 'truncated\n'), null, `${state}: ${text}`)
    }
  }
})

test('the last verdict on the head commit is the one that counts', async () => {
  const blocked = review('Unread files: a.ts', { state: 'CHANGES_REQUESTED' })
  const unread = review('Unread files: a.ts')
  assert.equal(await problemOf([unread, blocked]), null)
  assertReason(await problemOf([blocked, unread]), REQUIRED)
})

test('a comment verdict with the line that says no file is unread passes, whatever else it says', async () => {
  const bodies = {
    alone: REQUIRED,
    'spaces around it': `No findings.\n   ${REQUIRED}   `,
    'findings before and after': `ISSUE a.ts:3 — wrong\n${REQUIRED}\nSUGGESTION b.ts:4 — rename`,
    'a line that says "not reviewed"': `Not reviewed: a.md\n${REQUIRED}`,
    'a finding that says "not reviewed"': `ISSUE a.ts:3 — the input is not reviewed by any guard\n${REQUIRED}`,
  }
  for (const [label, text] of Object.entries(bodies)) {
    assert.equal(await problemOf([review(text)]), null, label)
  }
})

test('a comment verdict without the exact line that says no file is unread is a problem that names that line', async () => {
  const bodies = {
    '#2346': 'Not reviewed: docs/database.md',
    '#2345':
      'No CRITICAL, ISSUE or SUGGESTION was posted for the 229 changed files that were reviewed. The review is incomplete: the patches of the two files below were too large for the review tools to return in full, so only their first lines were seen. Whether their text matches the code (for example the docs/security.md §15 exception entries for the new `users` reads) is not checked.\nNot reviewed: docs/database.md, docs/security.md',
    '#2320':
      "No CRITICAL, ISSUE or SUGGESTION findings in the 21 changed files reviewed.\nNot reviewed: docs/database.md, docs/security.md\n\nThe PR changes 23 files. Two of them are entries 21 and 23 of the PR file list. They have no patch I could read: the diff tool output went over its size limit, and no `.pr-head/` copy exists (INDEX.txt is empty). Their paths come from where they fall in the file list, between `CLAUDE.md` and `docs/decisions.md` and after `docs/decisions.md`. Because of this, I did not check one claim in the diff. `access-rules.md` removes five R-ACCESS-09 history-read bullets, and `docs/decisions.md` 377 says the new §15 entries (k) to (n) of `docs/security.md` now cover them. That claim is not established.\n\nWhat I checked in the other files:\n- The new catalogue test uses `ruleIds` and `SECURITY_DIR`, which `catalogue.repo.test.mjs` already defines. Its tags match `vocabulary.json` after the change to ASSESS.\n- Both new test names are in `catalogue.mutations.json`, and both tests carry `// GROUP: catalogue-always-blocks`.\n- The catalogue line shifts match the lines this PR adds or removes: +3 in `supabase-rls/SKILL.md`, +2 in `security/SKILL.md`, −5 in `access-rules.md` before R-ACCESS-10.\n- CHK-DB-11 `enforces` and the new rules' `checks` agree with each other.\n- Nothing outside the edited files refers to the removed `no-answer-exposure` and `soft-delete-only` check sections, or to code-review-skill check 10. The only exception is a prose comment at `packages/db/src/__integration__/cleanup.ts:74`.\n- `security-rules-mirror.test.mjs` still matches: the `## \\`supabase/migrations/**/*.sql\\`` section keeps its R-ORG-03 line.",
    '#2273':
      'SUGGESTION .claude/hooks/check-migration-column-steps.mjs:152 — `blankComments` is about 89 lines; components.md §3 sets a 30-line target\nNot reviewed: the third changed file in the PR file list (by repo naming convention most likely `.claude/hooks/check-migration-column-steps.mutations.json`). Even a one-file page of its patch was too large for the diff tools, `.pr-head/INDEX.txt` is empty, and `get_file_contents` is not granted. So I could not check the `// GROUP:` mutation ids in the two new suites against their `.mutations.json` entries.',
    'no line at all': 'No findings.',
    'inside a sentence': 'No findings. Unread files: none',
    'with an exception': 'Unread files: none, except a.md',
    'a file is named': 'Unread files: a.md',
    'other case': 'unread files: none',
  }
  const verdicts = Object.entries(bodies).map(([label, text]) => [label, review(text)])
  verdicts.push(['on the marker line', review('', { body: `${MARKER} ${REQUIRED}\nNo findings.` })])
  const accepted = []
  for (const [label, verdict] of verdicts) {
    const problem = await problemOf([verdict])
    if (!problem?.includes(REQUIRED)) accepted.push(`${label}: ${problem}`)
  }
  assert.deepEqual(accepted, [])
})

test('a comment verdict with CRLF line ends and the required line passes', async () => {
  assert.equal(await problemOf([review(`No findings.\r\n${REQUIRED}\r\nDone.\r\n`)]), null)
})

test('every reason tells the reader how to run the check again', async () => {
  const paths = {
    'no verdict': [[]],
    'unexpected state': [[review(CLEAN_TEXT, { state: 'APPROVED' })]],
    'missing line': [[review('No findings.')]],
    'missing index': [[review()], null],
    'unfinished index': [[review()], 'deleted "c.bin"\n'],
    'unread index line': [[review()], 'truncated\ncomplete\n'],
  }
  const misses = []
  for (const [label, [reviews, index]] of Object.entries(paths)) {
    const problem = await problemOf(reviews, index)
    if (!problem?.endsWith('Re-run the job or push a new commit.')) {
      misses.push(`${label}: ${problem}`)
    }
  }
  assert.deepEqual(misses, [])
})

test('a comment verdict is a problem when the index holds a line for an unread file', async () => {
  const offending = [
    'not-fetched "big.bin" — http 404',
    'truncated',
    'surprise "x.ts"',
    'patched "x.ts"',
  ]
  for (const line of offending) {
    const index = `patch "a.ts" (modified) → .pr-head/files/1.patch\n${line}\ncomplete\n`
    assertReason(await problemOf([review()], index), line, line)
  }
})

test('a comment verdict is a problem when the index is missing or unfinished', async () => {
  const cases = {
    missing: null,
    empty: '',
    'cut off': 'patch "a.ts" (modified) → .pr-head/files/1.patch\n',
    'cut inside the last line': 'deleted "c.bin"\ncompl',
    'a line after the complete line': 'complete\ndeleted "c.bin"\n',
  }
  for (const [label, index] of Object.entries(cases)) {
    assertReason(await problemOf([review()], index), '', label)
  }
})

test('a comment verdict passes when every file was readable', async () => {
  assert.equal(await problemOf([review()], CLEAN_INDEX), null)
  assert.equal(await problemOf([review()], 'complete\n'), null)
})

test('a review that is not the bot verdict on the head commit does not count', async () => {
  assert.equal(await problemOf([review()]), null)
  const others = {
    'another user': { user: { login: 'someone' } },
    'deleted user': { user: null },
    'another commit': { commit_id: 'oldsha' },
    'no marker': { body: CLEAN_TEXT },
    'marker not first': { body: `${CLEAN_TEXT}\n${MARKER}` },
    'null body': { body: null },
  }
  for (const [label, overrides] of Object.entries(others)) {
    assertReason(await problemOf([review(CLEAN_TEXT, overrides)]), '', label)
  }
})

test('a verdict in any other state is a problem', async () => {
  for (const state of ['APPROVED', 'PENDING']) {
    assertReason(await problemOf([review(CLEAN_TEXT, { state })]), '', state)
  }
})

// ---------------------------------------------------------------- with the index writer

/** The INDEX.txt that pr-head-files.mjs writes for `files`; a head request for `lost.bin` fails. */
async function writtenIndex(files) {
  const { main } = await import('./pr-head-files.mjs')
  return inSandbox(async (sandbox) => {
    const origCwd = process.cwd()
    const origFetch = globalThis.fetch
    process.chdir(sandbox)
    globalThis.fetch = async (url) => {
      if (url.includes('/pulls/')) return { ok: true, json: async () => files }
      if (url.includes('lost.bin')) return { ok: false, status: 404 }
      return { ok: true, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(1) }
    }
    try {
      await main()
      return await readFile('.pr-head/INDEX.txt', 'utf8')
    } finally {
      globalThis.fetch = origFetch
      process.chdir(origCwd)
    }
  })
}

test('the index that the file fetcher writes passes until one head copy is missing', async () => {
  const readable = [
    { filename: 'new.ts', previous_filename: 'old.ts', status: 'renamed', patch: '@@ a' },
    { filename: 'big.bin', status: 'added' },
    { filename: 'gone.bin', status: 'removed' },
  ]
  assert.equal(await problemOf([review()], await writtenIndex(readable)), null)
  const unread = [...readable, { filename: 'lost.bin', status: 'modified' }]
  assertReason(await problemOf([review()], await writtenIndex(unread)), 'lost.bin')
})

// ---------------------------------------------------------------- main and the program

const ENV = { GH_TOKEN: 'test-token', REPO: 'okpilot/lmsplus_v2', PR_NUMBER: '42', HEAD_SHA: HEAD }

// Preloaded into a spawned run. It serves `stub.json` and logs each request to `requests.log`.
const FETCH_STUB = `
import { appendFileSync, readFileSync } from 'node:fs'
const stub = JSON.parse(readFileSync('stub.json', 'utf8'))
globalThis.fetch = async (url, init = {}) => {
  const request = {
    url: String(url),
    authorization: new Headers(init.headers).get('authorization'),
    hasSignal: init.signal instanceof AbortSignal,
  }
  appendFileSync('requests.log', JSON.stringify(request) + '\\n')
  if (stub.throws) throw new Error(stub.throws)
  const page = Number(new URL(request.url).searchParams.get('page') ?? 1)
  return { ok: true, status: 200, headers: new Headers(), json: async () => stub.pages[page - 1] ?? [] }
}
`

async function inSandbox(run) {
  const sandbox = await mkdtemp(join(tmpdir(), 'pr-verdict-check-test-'))
  try {
    return await run(sandbox)
  } finally {
    await rm(sandbox, { recursive: true, force: true })
  }
}

/** Runs the script as a program. `index: null` leaves `.pr-head/INDEX.txt` out. */
async function runProgram({ pages = [[]], throws, index = CLEAN_INDEX }) {
  return inSandbox(async (sandbox) => {
    await writeFile(join(sandbox, 'stub.mjs'), FETCH_STUB)
    await writeFile(join(sandbox, 'stub.json'), JSON.stringify({ pages, throws }))
    if (index !== null) {
      await mkdir(join(sandbox, '.pr-head'))
      await writeFile(join(sandbox, '.pr-head', 'INDEX.txt'), index)
    }
    const stubUrl = pathToFileURL(join(sandbox, 'stub.mjs')).href
    const run = spawnSync(process.execPath, ['--import', stubUrl, SCRIPT], {
      cwd: sandbox,
      env: { ...process.env, ...ENV },
      encoding: 'utf8',
      timeout: 30_000,
    })
    const log = await readFile(join(sandbox, 'requests.log'), 'utf8').catch(() => '')
    const requests = log
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
    return { status: run.status, output: run.stdout + run.stderr, requests }
  })
}

function errorLine(output) {
  return output.split('\n').find((line) => line.startsWith('::error::'))
}

test('the program fails with an escaped error line when the verdict has a problem', async () => {
  const index = 'not-fetched "100%.md" — http 404\ncomplete\n'
  const run = await runProgram({ pages: [[review()]], index })
  assert.match(errorLine(run.output) ?? '', /100%25\.md/, run.output)
  assert.equal(run.status, 1)
})

test('the program fails with an escaped error line when a request throws', async () => {
  const run = await runProgram({ throws: 'net 5% down\r\nretry' })
  assert.match(errorLine(run.output) ?? '', /net 5%25 down%0D%0Aretry/, run.output)
  assert.equal(run.status, 1)
})

test('the program passes a clean verdict found on the second page of reviews', async () => {
  const others = Array.from({ length: 100 }, () => review('x', { commit_id: 'oldsha' }))
  const run = await runProgram({ pages: [others, [review()]] })
  assert.equal(run.status, 0, run.output)
  const urls = run.requests.map((request) => new URL(request.url))
  assert.deepEqual(
    urls.map((url) => [url.origin + url.pathname, url.searchParams.get('per_page')]),
    [
      ['https://api.github.com/repos/okpilot/lmsplus_v2/pulls/42/reviews', '100'],
      ['https://api.github.com/repos/okpilot/lmsplus_v2/pulls/42/reviews', '100'],
    ],
  )
  for (const request of run.requests) {
    assert.match(request.authorization ?? '', /test-token/)
    assert.equal(request.hasSignal, true, 'request has no timeout signal')
  }
})

test('the program treats a missing index file as unread, not as a read error', async () => {
  const comment = await runProgram({ pages: [[review()]], index: null })
  assert.ok(errorLine(comment.output), comment.output)
  assert.equal(comment.status, 1)
  const blocked = await runProgram({
    pages: [[review('x', { state: 'CHANGES_REQUESTED' })]],
    index: null,
  })
  assert.equal(blocked.status, 0, blocked.output)
})

/** Calls main() in this process, in a sandbox, with `fetch` stubbed and `ENV` set. */
async function rejectsFromMain(fetchImpl, setUp, expected) {
  const { main } = await load()
  await inSandbox(async (sandbox) => {
    const origCwd = process.cwd()
    const origFetch = globalThis.fetch
    const origEnv = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]))
    Object.assign(process.env, ENV)
    process.chdir(sandbox)
    globalThis.fetch = fetchImpl
    try {
      await setUp()
      await assert.rejects(main(), expected)
    } finally {
      globalThis.fetch = origFetch
      process.chdir(origCwd)
      for (const [key, value] of Object.entries(origEnv)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
}

test('the check throws when a page of reviews cannot be fetched', async () => {
  await rejectsFromMain(
    async () => ({ ok: false, status: 500, headers: new Headers(), json: async () => [] }),
    async () => {},
    /500/,
  )
})

test('the check throws when the index exists but cannot be read', async () => {
  await rejectsFromMain(
    async () => ({ ok: true, headers: new Headers(), json: async () => [review()] }),
    () => mkdir('.pr-head/INDEX.txt', { recursive: true }),
    /EISDIR/,
  )
})
