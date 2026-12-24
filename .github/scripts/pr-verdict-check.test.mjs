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
import { inTurn, onFakeClock } from './fake-clock.testkit.mjs'

const SCRIPT = fileURLToPath(new URL('./pr-verdict-check.mjs', import.meta.url))
// Loaded inside each test, so each test reports its own failure.
const load = () => import('./pr-verdict-check.mjs')

const HEAD = 'headsha1'
const RUN_START = '2026-12-24T10:00:00Z'
const IN_RUN = '2026-12-24T10:05:00Z'
const BEFORE_RUN = '2026-12-24T09:59:59Z'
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
    submitted_at: IN_RUN,
    body: `${MARKER}\n${text}`,
    ...overrides,
  }
}

async function problemOf(reviews, index = CLEAN_INDEX, runStartedAt = RUN_START) {
  const { verdictProblem } = await load()
  return verdictProblem({ reviews, headSha: HEAD, index, runStartedAt })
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

test('a comment verdict with a second line about unread files is a problem that quotes it', async () => {
  const second = 'Unread files: a.md'
  const bodies = {
    'next line': `${REQUIRED}\n${second}`,
    'after findings, indented': `${REQUIRED}\nSUGGESTION b.ts:4 — rename\n   ${second}  `,
  }
  const misses = []
  for (const [label, text] of Object.entries(bodies)) {
    const problem = await problemOf([review(text)])
    if (!problem?.includes(second)) misses.push(`${label}: ${problem}`)
  }
  for (const [label, text] of Object.entries({
    'named file first': `${second}\n${REQUIRED}`,
    'the clean line twice': `${REQUIRED}\n${REQUIRED}`,
  })) {
    const problem = await problemOf([review(text)])
    if (typeof problem !== 'string') misses.push(`${label}: ${problem}`)
  }
  assert.deepEqual(misses, [])
})

test('a comment verdict with any other line that mentions unread files is a problem, however it is decorated', async () => {
  const seconds = [
    'Unread files:',
    '- `Unread files: a.md`',
    '**Unread files:** a.md',
    'ISSUE: Unread files: a.md',
  ]
  const bodies = seconds.map((second) => `${REQUIRED}\n${second}`)
  // The only line about unread files, but decorated.
  bodies.push('- Unread files: none', '- `Unread files: none`')
  const accepted = []
  for (const text of bodies) {
    const problem = await problemOf([review(text)])
    if (typeof problem !== 'string') accepted.push(`${JSON.stringify(text)}: ${problem}`)
  }
  assert.deepEqual(accepted, [])
})

test('a comment verdict with a second line about unread files in another case or format is a problem', async () => {
  const seconds = [
    '**Unread files**: a.md',
    'unread files: a.md',
    'Unread Files: a.md',
    'Unread files : a.md',
    '__Unread files__: a.md',
    '**Unread** files: a.md',
    'Unread file: a.md',
    'Unread files (2): a.md',
    'Unread file(s): a.md',
    'Unread file (s): a.md',
    'Unread file/s: a.md',
  ]
  const accepted = []
  for (const second of seconds) {
    const problem = await problemOf([review(`${REQUIRED}\n${second}`)])
    if (typeof problem !== 'string') accepted.push(`${second}: ${problem}`)
  }
  assert.deepEqual(accepted, [])
})

test('a line that names unread files with no colon does not block a clean comment verdict', async () => {
  assert.equal(await problemOf([review(`two unread files remain\n${REQUIRED}`)]), null)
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
    'second unread line': [[review(`${REQUIRED}\nUnread files: a.md`)]],
    'verdict older than the run': [[review(CLEAN_TEXT, { submitted_at: BEFORE_RUN })]],
    'no run start': [[review()], CLEAN_INDEX, ''],
  }
  const misses = []
  for (const [label, args] of Object.entries(paths)) {
    const problem = await problemOf(...args)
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

// ---------------------------------------------------------------- only a verdict of this run

test('a verdict submitted before this run does not count, in any state', async () => {
  const misses = []
  for (const state of ['COMMENTED', 'CHANGES_REQUESTED', 'DISMISSED']) {
    const older = review(CLEAN_TEXT, { state, submitted_at: BEFORE_RUN })
    const problem = await problemOf([older])
    if (typeof problem !== 'string') misses.push(`${state}: ${problem}`)
  }
  assert.deepEqual(misses, [])
})

test('a verdict counts from the instant this run started, compared as times', async () => {
  // The same instant as RUN_START, written in other forms.
  for (const submitted_at of [RUN_START, '2026-12-24T10:00:00.000Z']) {
    assert.equal(await problemOf([review(CLEAN_TEXT, { submitted_at })]), null, submitted_at)
  }
  // 09:00 UTC: one hour before the run, although its text sorts after RUN_START.
  const earlier = review(CLEAN_TEXT, { submitted_at: '2026-12-24T11:00:00+02:00' })
  assertReason(await problemOf([earlier]), '', 'earlier instant with a later text')
})

test('a run with a missing or unreadable start time is a problem', async () => {
  const { verdictProblem } = await load()
  const accepted = []
  for (const runStartedAt of [undefined, '', 'yesterday']) {
    const args = { reviews: [review()], headSha: HEAD, index: CLEAN_INDEX, runStartedAt }
    const problem = verdictProblem(args)
    if (typeof problem !== 'string') accepted.push(`${runStartedAt}: ${problem}`)
  }
  assert.deepEqual(accepted, [])
})

test('a review with no submission time does not count as a verdict of this run', async () => {
  assert.equal(await problemOf([review()]), null)
  assertReason(await problemOf([review(CLEAN_TEXT, { submitted_at: undefined })]))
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

const ENV = {
  GH_TOKEN: 'test-token',
  REPO: 'okpilot/lmsplus_v2',
  PR_NUMBER: '42',
  HEAD_SHA: HEAD,
  RUN_STARTED_AT: RUN_START,
}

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
async function runProgram({ pages = [[]], throws, index = CLEAN_INDEX, without }) {
  return inSandbox(async (sandbox) => {
    await writeFile(join(sandbox, 'stub.mjs'), FETCH_STUB)
    await writeFile(join(sandbox, 'stub.json'), JSON.stringify({ pages, throws }))
    if (index !== null) {
      await mkdir(join(sandbox, '.pr-head'))
      await writeFile(join(sandbox, '.pr-head', 'INDEX.txt'), index)
    }
    const stubUrl = pathToFileURL(join(sandbox, 'stub.mjs')).href
    const env = { ...process.env, ...ENV }
    if (without) delete env[without]
    const run = spawnSync(process.execPath, ['--import', stubUrl, SCRIPT], {
      cwd: sandbox,
      env,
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

function warningLines(output) {
  return output.split('\n').filter((line) => line.startsWith('::warning::'))
}

test('the program fails when the only verdict is from an earlier run', async () => {
  const older = review('x', { state: 'CHANGES_REQUESTED', submitted_at: BEFORE_RUN })
  const run = await runProgram({ pages: [[older]] })
  assert.equal(run.status, 1, run.output)
  assert.ok(errorLine(run.output), run.output)
})

test('the program fails when it is not told when the run started', async () => {
  const run = await runProgram({ pages: [[review()]], without: 'RUN_STARTED_AT' })
  assert.equal(run.status, 1, run.output)
  assert.ok(errorLine(run.output), run.output)
})

test('a blocking or dismissed verdict passes with one warning that names the unread file', async () => {
  const index = 'not-fetched "100%.md" — http 404\ncomplete\n'
  for (const state of ['CHANGES_REQUESTED', 'DISMISSED']) {
    const run = await runProgram({ pages: [[review('Unread files: 100%.md', { state })]], index })
    assert.equal(run.status, 0, `${state}: ${run.output}`)
    const warnings = warningLines(run.output)
    assert.equal(warnings.length, 1, `${state}: ${run.output}`)
    assert.match(warnings[0], /100%25\.md/, state)
    const clean = await runProgram({ pages: [[review('Unread files: 100%.md', { state })]] })
    assert.equal(clean.status, 0, `${state}: ${clean.output}`)
    assert.deepEqual(warningLines(clean.output), [], state)
  }
})

test('a blocking verdict whose one line about unread files is decorated gets no warning', async () => {
  const verdict = review('**Unread files**: a.md', { state: 'CHANGES_REQUESTED' })
  const run = await runProgram({ pages: [[verdict]] })
  assert.equal(run.status, 0, run.output)
  assert.deepEqual(warningLines(run.output), [], run.output)
})

test('a blocking or dismissed verdict without exactly one line about unread files is warned about once', async () => {
  const index = 'not-fetched "100%.md" — http 404\ncomplete\n'
  const bodies = {
    'no line': 'ISSUE a.ts:3 — wrong',
    'two lines': `${REQUIRED}\n- \`Unread files: a.md\``,
  }
  const ABOUT = /line(?:s|\(s\))? about unread files/
  const misses = []
  for (const state of ['CHANGES_REQUESTED', 'DISMISSED']) {
    for (const [label, text] of Object.entries(bodies)) {
      const pages = [[review(text, { state })]]
      const cases = {
        'clean index': [await runProgram({ pages }), [ABOUT]],
        'index problem': [await runProgram({ pages, index }), [ABOUT, /100%25\.md/]],
      }
      for (const [name, [run, parts]] of Object.entries(cases)) {
        const warnings = warningLines(run.output)
        const named = warnings.length === 1 && parts.every((part) => part.test(warnings[0]))
        if (run.status !== 0 || !named) {
          misses.push(`${state}, ${label}, ${name}: exit ${run.status} ${run.output}`)
        }
      }
    }
  }
  assert.deepEqual(misses, [])
})

// ---------------------------------------------------------------- the review workflow

const WORKFLOW = new URL('../workflows/claude-review.yml', import.meta.url)

/** The text of the `prompt:` block of the workflow. */
async function reviewPrompt(text) {
  const { readRunBody } = await import('../../.claude/hooks/ci-run-steps.mjs')
  const lines = text.split('\n')
  const at = lines.findIndex((line) => /^\s*prompt:/.test(line))
  assert.notEqual(at, -1, 'the workflow has no prompt')
  const indent = lines[at].length - lines[at].trimStart().length
  const [body] = readRunBody(lines, at, indent, lines[at].trim().slice('prompt:'.length))
  return body.join('\n')
}

/** Runs a step script with a scratch `GITHUB_ENV`, far from UTC; returns what it wrote there. */
async function githubEnvOf(script) {
  return inSandbox(async (sandbox) => {
    const file = join(sandbox, 'github-env')
    await writeFile(file, '')
    const run = spawnSync('bash', ['-eo', 'pipefail', '-c', script], {
      cwd: sandbox,
      env: { PATH: process.env.PATH, GITHUB_ENV: file, TZ: 'Asia/Kolkata' },
      encoding: 'utf8',
      timeout: 30_000,
    })
    assert.equal(run.status, 0, run.stderr)
    return readFile(file, 'utf8')
  })
}

test('the review job records its start and fails an unread file before older verdicts are dismissed', async () => {
  const { jobSteps } = await import('../../.claude/hooks/ci-run-steps.mjs')
  const text = await readFile(WORKFLOW, 'utf8')
  const steps = jobSteps(text, 'review')
  const misses = []

  const script = steps[0].run ?? ''
  if (!script.includes('GITHUB_ENV')) {
    misses.push('the first step does not write to GITHUB_ENV')
  } else {
    const before = Math.floor(Date.now() / 1000) * 1000
    const written = await githubEnvOf(script)
    const stamp = /^RUN_STARTED_AT=(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)$/m.exec(written)?.[1]
    const time = Date.parse(stamp ?? '')
    if (!(time >= before && time <= Date.now())) {
      misses.push(`the first step does not write the current UTC time: ${written}`)
    }
  }

  const check = steps.findIndex((step) => step.run?.includes('pr-verdict-check.mjs'))
  const review = steps.findIndex((step) => step.name === 'Review')
  const supersede = steps.findIndex((step) => step.name === 'Supersede older verdicts')
  assert.ok(review !== -1 && supersede !== -1, 'the steps around the check are missing')
  if (check === -1) {
    misses.push('no step runs pr-verdict-check.mjs')
  } else {
    if (!(review < check && check < supersede)) misses.push('the check step is out of order')
    if (steps[check].unsupported.includes('continue-on-error')) {
      misses.push('the check step has continue-on-error')
    }
    const env = steps[check].env.split('\n').map((line) => line.trim())
    for (const [name, value] of [
      ['GH_TOKEN', 'github.token'],
      ['REPO', 'github.repository'],
      ['PR_NUMBER', 'github.event.pull_request.number'],
      ['HEAD_SHA', 'github.event.pull_request.head.sha'],
      ['RUN_STARTED_AT', 'env.RUN_STARTED_AT'],
    ]) {
      const line = `${name}: \${{ ${value} }}`
      if (!env.includes(line)) misses.push(`the check step lacks the env "${line}"`)
    }
  }

  const prompt = await reviewPrompt(text)
  if (!prompt.includes(REQUIRED)) misses.push(`the prompt lacks "${REQUIRED}"`)
  if (prompt.includes('Not reviewed')) misses.push('the prompt still says "Not reviewed"')
  if (prompt.replace(/\s+/g, ' ').includes('The file counts as read.')) {
    misses.push('the prompt still says "The file counts as read."')
  }

  assert.deepEqual(misses, [])
})

test('the review prompt says how to read a long line and gives the required line on its own', async () => {
  const prompt = await reviewPrompt(await readFile(WORKFLOW, 'utf8'))
  const misses = []
  if (!prompt.includes('allow_large')) misses.push('the prompt lacks "allow_large"')
  if (!prompt.split('\n').some((line) => line.trim() === REQUIRED)) {
    misses.push(`no line of the prompt is exactly "${REQUIRED}"`)
  }
  assert.deepEqual(misses, [])
})

/** The `if:` text of the step `name`, or '' when the step has none. */
function stepCondition(text, name) {
  const at = text.indexOf(`- name: ${name}\n`)
  assert.notEqual(at, -1, `the workflow has no step "${name}"`)
  const step = text.slice(at).split(/\n {6}- /)[0]
  return /^ {8}if: (.*)$/m.exec(step)?.[1] ?? ''
}

test('the check of the verdict runs after a good review and its failure keeps older blocks', async () => {
  const { jobSteps } = await import('../../.claude/hooks/ci-run-steps.mjs')
  const text = await readFile(WORKFLOW, 'utf8')
  const steps = jobSteps(text, 'review')
  const check = steps.find((step) => step.run?.includes('pr-verdict-check.mjs'))
  // Nothing may swallow the exit code.
  assert.equal(check?.run, 'node .github/scripts/pr-verdict-check.mjs')
  // `success()` skips a step after a failed one.
  const condition = "success() && env.CLAUDE_CODE_OAUTH_TOKEN != ''"
  assert.equal(stepCondition(text, 'Fail an unread file that does not block'), condition)
  assert.equal(stepCondition(text, 'Supersede older verdicts'), condition)
})

test('a failed copy of the changes stops the job before the review runs', async () => {
  const { jobSteps } = await import('../../.claude/hooks/ci-run-steps.mjs')
  const text = await readFile(WORKFLOW, 'utf8')
  const steps = jobSteps(text, 'review')
  const copy = steps.findIndex((step) => step.run?.includes('pr-head-files.mjs'))
  const review = steps.findIndex((step) => step.name === 'Review')
  assert.ok(copy !== -1 && review !== -1, 'the copy step or the review step is missing')
  // A step with no status function in its `if:` does not run after a failed step.
  const condition = "env.CLAUDE_CODE_OAUTH_TOKEN != ''"
  assert.deepEqual(
    {
      copyContinuesOnError: steps[copy].unsupported.includes('continue-on-error'),
      copyIsBeforeReview: copy < review,
      copyIf: stepCondition(text, steps[copy].name),
      reviewIf: stepCondition(text, 'Review'),
    },
    {
      copyContinuesOnError: false,
      copyIsBeforeReview: true,
      copyIf: condition,
      reviewIf: condition,
    },
  )
})

test('the review job checks out the current tip of the base branch', async () => {
  const text = await readFile(WORKFLOW, 'utf8')
  const at = text.indexOf('- uses: actions/checkout@')
  assert.notEqual(at, -1, 'the workflow has no checkout step')
  const step = text.slice(at).split(/\n {6}- /)[0]
  assert.match(step, /^\s*ref: \$\{\{ github\.event\.pull_request\.base\.ref \}\}\s*(#.*)?$/m)
  assert.ok(!text.includes('base.sha'), 'the workflow still names base.sha')
})

/** The lines of the step "Review" of the workflow. */
function reviewStep(text) {
  const at = text.indexOf('- name: Review\n')
  assert.notEqual(at, -1, 'the workflow has no step "Review"')
  return text
    .slice(at)
    .split(/\n {6}- /)[0]
    .split('\n')
}

/** The words of the `claude_args` value of the step "Review", with their quotes removed. */
async function reviewerArgs(text) {
  const { readRunBody } = await import('../../.claude/hooks/ci-run-steps.mjs')
  const lines = reviewStep(text)
  const at = lines.findIndex((line) => /^\s*claude_args:/.test(line))
  assert.notEqual(at, -1, 'the step "Review" has no claude_args')
  const indent = lines[at].length - lines[at].trimStart().length
  const rest = lines[at].trim().slice('claude_args:'.length)
  const [body] = readRunBody(lines, at, indent, rest)
  const value = body.filter((line) => !line.trim().startsWith('#')).join(' ')
  const words = value.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) ?? []
  return words.map((word) => word.replace(/"([^"]*)"|'([^']*)'/g, '$1$2'))
}

/** Every value given to one of `flags`, as `--flag value …` or `--flag=value`. */
function valuesOf(args, ...flags) {
  const values = []
  let wanted = false
  for (const arg of args) {
    if (arg.startsWith('--')) {
      const [flag, ...inline] = arg.split('=')
      wanted = flags.includes(flag)
      if (wanted && inline.length > 0) values.push(inline.join('='))
    } else if (wanted) values.push(arg)
  }
  return values
}

/** The tool names of list values; a scope in parentheses stays on its name. */
const toolsOf = (values) => values.flatMap((v) => v.match(/[^,\s(]+(\([^)]*\))?/g) ?? [])

test('the reviewer is refused every tool call that needs approval', async () => {
  const args = await reviewerArgs(await readFile(WORKFLOW, 'utf8'))
  assert.deepEqual(valuesOf(args, '--permission-mode'), ['dontAsk'])
})

test('the reviewer is denied the shell and every tool that writes a file', async () => {
  const args = await reviewerArgs(await readFile(WORKFLOW, 'utf8'))
  const denied = toolsOf(valuesOf(args, '--disallowedTools', '--disallowed-tools'))
  const allowedToRun = ['Bash', 'Write', 'Edit', 'NotebookEdit'].filter((t) => !denied.includes(t))
  assert.deepEqual(allowedToRun, [], `not denied as a whole: ${allowedToRun.join(', ')}`)
})

test('the reviewer is granted its read tools and its four pull request tools, and no other', async () => {
  const text = await readFile(WORKFLOW, 'utf8')
  const args = await reviewerArgs(text)
  const granted = new Set(toolsOf(valuesOf(args, '--allowedTools', '--allowed-tools')))
  assert.deepEqual([...granted].sort(), [
    'Glob',
    'Grep',
    'Read',
    'mcp__github__create_and_submit_pull_request_review',
    'mcp__github__get_pull_request_diff',
    'mcp__github__get_pull_request_files',
    'mcp__github_inline_comment__create_inline_comment',
  ])
  for (const settings of valuesOf(args, '--settings')) {
    assert.equal(JSON.parse(settings).permissions?.allow, undefined, 'the settings grant a tool')
  }
  assert.ok(
    !reviewStep(text).some((line) => /^ {10}settings:/.test(line)),
    'the step "Review" has a settings input',
  )
})

test('a comment verdict over an unread file fails with no extra warning', async () => {
  const index = 'not-fetched "big.bin" — http 404\ncomplete\n'
  const run = await runProgram({ pages: [[review()]], index })
  assert.equal(run.status, 1, run.output)
  assert.deepEqual(warningLines(run.output), [], run.output)
})

/** Calls main() in this process, in a sandbox, with `fetch` stubbed and `ENV` set. */
async function fromMain(fetchImpl, setUp) {
  const { main } = await load()
  return inSandbox(async (sandbox) => {
    const origCwd = process.cwd()
    const origFetch = globalThis.fetch
    const origEnv = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]))
    Object.assign(process.env, ENV)
    process.chdir(sandbox)
    globalThis.fetch = fetchImpl
    try {
      await setUp()
      return await main()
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

test('the check throws when a page of reviews cannot be fetched', async (t) => {
  const failed = async () => new Response(null, { status: 500 })
  await onFakeClock(t, () =>
    assert.rejects(
      fromMain(failed, async () => {}),
      /500/,
    ),
  )
})

test('the check throws when the index exists but cannot be read', async () => {
  await assert.rejects(
    fromMain(
      async () => ({ ok: true, headers: new Headers(), json: async () => [review()] }),
      () => mkdir('.pr-head/INDEX.txt', { recursive: true }),
    ),
    /EISDIR/,
  )
})

// ---------------------------------------------------------------- main: a short fault of GitHub

const answer = (status) => () => new Response(null, { status })

/** Runs main() over a clean index, with `reviews` answering each request. */
async function runOverReviews(t, reviews) {
  const setUp = async () => {
    await mkdir('.pr-head')
    await writeFile('.pr-head/INDEX.txt', CLEAN_INDEX)
  }
  const outcome = await onFakeClock(t, () =>
    fromMain(async () => reviews.next(), setUp).then(
      ({ problem }) => ({ problem }),
      (error) => ({ rejected: error.message }),
    ),
  )
  return { ...outcome, requests: reviews.calls() }
}

test('a good verdict passes when the first request for the reviews gets a server fault', async (t) => {
  const reviews = inTurn(answer(502), () => Response.json([review()]))
  assert.deepEqual(await runOverReviews(t, reviews), { problem: null, requests: 2 })
})

test('the check fails with the status after three server faults', async (t) => {
  const { rejected, requests } = await runOverReviews(t, inTurn(answer(502)))
  assert.deepEqual(
    { namesTheStatus: /502/.test(rejected), requests },
    { namesTheStatus: true, requests: 3 },
  )
})

test('a good verdict on an earlier page does not pass when a later page cannot be fetched', async (t) => {
  const full = Array.from({ length: 100 }, () => review())
  const reviews = inTurn(() => Response.json(full), answer(404))
  assert.deepEqual(await runOverReviews(t, reviews), {
    rejected: 'pulls/reviews page 2 failed: 404',
    requests: 2,
  })
})

test('the check fails at once when the reviews are not found', async (t) => {
  const reviews = inTurn(answer(404), () => Response.json([review()]))
  const { rejected, requests } = await runOverReviews(t, reviews)
  assert.deepEqual(
    { namesTheStatus: /404/.test(rejected), requests },
    { namesTheStatus: true, requests: 1 },
  )
})
