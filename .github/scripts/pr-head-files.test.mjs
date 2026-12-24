// Tests for pr-head-files.mjs. No network I/O — main() runs against a stubbed fetch.
// Run: node --test .github/scripts/pr-head-files.test.mjs

import '../../.claude/hooks/git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { inTurn, onFakeClock } from './fake-clock.testkit.mjs'
import { indexLine, main, safePath } from './pr-head-files.mjs'

// ---------------------------------------------------------------- safePath

test('safePath rejects an absolute path', () => {
  assert.equal(safePath('/etc/passwd'), 'absolute path')
})

test('safePath rejects a .. path segment', () => {
  assert.equal(safePath('a/../../etc/passwd'), '.. path segment')
})

test('safePath rejects a .git/ path', () => {
  assert.equal(safePath('.git/config'), '.git/ path')
})

test('safePath accepts a normal nested path', () => {
  assert.equal(safePath('apps/web/app/app/quiz/page.tsx'), null)
})

// ---------------------------------------------------------------- indexLine

test('indexLine writes fetched and not-fetched paths with their reason', () => {
  const results = [
    { path: 'a.ts', fetched: true, file: 'f/1' },
    { path: 'b.ts', fetched: false, reason: 'http 404' },
  ]
  assert.deepEqual(results.map(indexLine), [
    'fetched "a.ts" → f/1',
    'not-fetched "b.ts" — http 404',
  ])
})

test('indexLine escapes a newline in a path so one filename cannot forge a second line', () => {
  const results = [
    { path: 'decoy.ts\nfetched payload.bin', fetched: true, file: 'f/1' },
    { path: 'payload.bin', fetched: false, reason: 'http 404' },
  ]
  assert.deepEqual(results.map(indexLine), [
    'fetched "decoy.ts\\nfetched payload.bin" → f/1',
    'not-fetched "payload.bin" — http 404',
  ])
})

test('indexLine quotes a path holding the field separators so it maps to one copy', () => {
  assert.equal(
    indexLine({ path: 'x.ts → .pr-head/files/2', fetched: true, file: 'f/1' }),
    'fetched "x.ts → .pr-head/files/2" → f/1',
  )
})

// ---------------------------------------------------------------- main (I/O, fetch stubbed)

const TEST_ENV = {
  GH_TOKEN: 'test-token',
  REPO: 'okpilot/lmsplus_v2',
  PR_NUMBER: '42',
  HEAD_SHA: 'deadbeef',
}

/** Runs `run(sandbox)` in a fresh cwd with `fetch` stubbed and `TEST_ENV` set; restores and
 *  removes everything after. */
async function withMainSandbox(fetchImpl, run) {
  const sandbox = await mkdtemp(join(tmpdir(), 'pr-head-files-test-'))
  const origCwd = process.cwd()
  const origFetch = globalThis.fetch
  const origEnv = Object.fromEntries(Object.keys(TEST_ENV).map((k) => [k, process.env[k]]))
  Object.assign(process.env, TEST_ENV)
  process.chdir(sandbox)
  globalThis.fetch = fetchImpl
  try {
    return await run(sandbox)
  } finally {
    globalThis.fetch = origFetch
    process.chdir(origCwd)
    for (const [key, value] of Object.entries(origEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(sandbox, { recursive: true, force: true })
  }
}

async function readGeneratedIndex(sandbox) {
  return readFile(join(sandbox, '.pr-head', 'INDEX.txt'), 'utf8')
}

test('main marks the index truncated when the file list fills every page up to the cap', async () => {
  let pageCount = 0
  const index = await withMainSandbox(
    async () => {
      pageCount++
      // patch present on every entry, so no head copy is requested: this test is only about
      // pagination and truncation.
      const page = Array.from({ length: 100 }, (_, i) => ({
        filename: `f-${pageCount}-${i}.ts`,
        status: 'modified',
        patch: '@@ -1 +1 @@',
      }))
      return { ok: true, json: async () => page }
    },
    async (sandbox) => {
      await main()
      return readGeneratedIndex(sandbox)
    },
  )
  assert.equal(pageCount, 30)
  const lines = index.split('\n')
  assert.equal(lines[0], 'truncated')
  assert.equal(lines.filter((line) => line.startsWith('patch ')).length, 3000)
  assert.deepEqual(lines.slice(-2), ['complete', ''])
  assert.equal(lines.length, 3003)
})

test('main does not mark the index truncated once a page returns fewer than the page size', async () => {
  let pageCount = 0
  const index = await withMainSandbox(
    async () => {
      pageCount++
      const length = pageCount === 1 ? 100 : 40
      const page = Array.from({ length }, (_, i) => ({
        filename: `g-${pageCount}-${i}.ts`,
        status: 'modified',
        patch: '@@ -1 +1 @@',
      }))
      return { ok: true, json: async () => page }
    },
    async (sandbox) => {
      await main()
      return readGeneratedIndex(sandbox)
    },
  )
  assert.equal(pageCount, 2)
  const lines = index.split('\n')
  assert.equal(lines.filter((line) => line.startsWith('patch ')).length, 140)
  assert.deepEqual(lines.slice(-2), ['complete', ''])
  assert.equal(lines.length, 142)
})

test('main records the http status when a per-file fetch returns a non-2xx response', async () => {
  const index = await withMainSandbox(
    async (url) => {
      if (url.includes('/pulls/')) {
        return { ok: true, json: async () => [{ filename: 'big.bin', status: 'added' }] }
      }
      return { ok: false, status: 404 }
    },
    async (sandbox) => {
      await main()
      return readGeneratedIndex(sandbox)
    },
  )
  assert.equal(index, 'not-fetched "big.bin" — http 404\ncomplete\n')
})

test('main treats a JSON content response as not a plain file, not as fetched', async () => {
  const index = await withMainSandbox(
    async (url) => {
      if (url.includes('/pulls/')) {
        return { ok: true, json: async () => [{ filename: 'submodule-dir', status: 'added' }] }
      }
      return { ok: true, headers: { get: () => 'application/json; charset=utf-8' } }
    },
    async (sandbox) => {
      await main()
      return readGeneratedIndex(sandbox)
    },
  )
  assert.equal(
    index,
    'not-fetched "submodule-dir" — not a plain file (submodule or directory)\ncomplete\n',
  )
})

test('main rejects when the pull-request files list itself cannot be fetched', async (t) => {
  await onFakeClock(t, () =>
    withMainSandbox(
      async () => ({ ok: false, status: 500 }),
      async () => {
        await assert.rejects(main(), /pulls\/files page 1 failed: 500/)
      },
    ),
  )
})

test('main encodes each path segment, leaving slashes intact, when requesting a head copy', async () => {
  let requestedUrl
  await withMainSandbox(
    async (url) => {
      if (url.includes('/pulls/')) {
        return {
          ok: true,
          json: async () => [{ filename: 'dir with space/file (1).ts', status: 'modified' }],
        }
      }
      requestedUrl = url
      return { ok: false, status: 404 }
    },
    async () => {
      await main()
    },
  )
  assert.equal(
    requestedUrl,
    'https://api.github.com/repos/okpilot/lmsplus_v2/contents/dir%20with%20space/file%20(1).ts?ref=deadbeef',
  )
})

test('main writes each fetched head copy to a numbered file and maps its path in the index', async () => {
  const result = await withMainSandbox(
    async (url) => {
      if (url.includes('/pulls/')) {
        return {
          ok: true,
          json: async () => [
            { filename: 'nested/CLAUDE.md', status: 'modified' },
            { filename: 'INDEX.txt', status: 'added' },
          ],
        }
      }
      return {
        ok: true,
        headers: { get: () => 'application/octet-stream' },
        arrayBuffer: async () => new TextEncoder().encode('binary-content').buffer,
      }
    },
    async (sandbox) => {
      await main()
      const index = await readGeneratedIndex(sandbox)
      const content = await readFile(join(sandbox, '.pr-head', 'files', '1'), 'utf8')
      const entries = await readdir(join(sandbox, '.pr-head'))
      return { index, content, entries }
    },
  )
  assert.equal(
    result.index,
    'fetched "nested/CLAUDE.md" → .pr-head/files/1\nfetched "INDEX.txt" → .pr-head/files/2\ncomplete\n',
  )
  assert.equal(result.content, 'binary-content')
  assert.deepEqual(result.entries.sort(), ['INDEX.txt', 'files'])
})

// ---------------------------------------------------------------- main: patch copies and index

const HEAD_COPY = {
  ok: true,
  headers: { get: () => 'application/octet-stream' },
  arrayBuffer: async () => new TextEncoder().encode('head-content').buffer,
}

/** Runs main() over one page of `files`. Returns the index, the copies and the head requests. */
async function runOverFiles(files, headResponse = () => HEAD_COPY) {
  const headRequests = []
  return withMainSandbox(
    async (url) => {
      if (url.includes('/pulls/')) return { ok: true, json: async () => files }
      headRequests.push(url)
      return headResponse(url)
    },
    async (sandbox) => {
      await main()
      const index = await readGeneratedIndex(sandbox)
      const dir = join(sandbox, '.pr-head', 'files')
      const copies = {}
      for (const name of await readdir(dir).catch(() => [])) {
        copies[name] = await readFile(join(dir, name), 'utf8')
      }
      return { index, copies, headRequests }
    },
  )
}

test('each patch is saved as written, numbered in list order, with no head request', async () => {
  const first = '@@ -1,3 +1,3 @@\n-old “quoted” line\n+new 100% line\r\n context\n '
  const second = '@@ -0,0 +1 @@\n+added\n\\ No newline at end of file'
  const { copies, headRequests } = await runOverFiles([
    { filename: 'big.bin', status: 'added' },
    { filename: 'a.ts', status: 'modified', patch: first },
    { filename: 'b.ts', status: 'added', patch: second },
  ])
  assert.equal(copies['1.patch'], first)
  assert.equal(copies['2.patch'], second)
  assert.equal(headRequests.length, 1)
  assert.match(headRequests[0], /\/contents\/big\.bin\?/)
})

test('the index maps each patched file to its patch copy under an escaped path', async () => {
  const { index } = await runOverFiles([
    { filename: 'a.ts', status: 'modified', patch: '@@ a' },
    { filename: 'decoy.ts\nfetched payload.bin', status: 'added', patch: '@@ b' },
  ])
  assert.equal(
    index,
    'patch "a.ts" (modified) → .pr-head/files/1.patch\n' +
      'patch "decoy.ts\\nfetched payload.bin" (added) → .pr-head/files/2.patch\n' +
      'complete\n',
  )
})

test('the index names the previous path of a renamed patched file without forging a line', async () => {
  const { index } = await runOverFiles([
    {
      filename: 'new.ts',
      previous_filename: 'old.ts\ncomplete',
      status: 'renamed',
      patch: '@@ a',
    },
  ])
  assert.equal(
    index,
    'patch "new.ts" (renamed from "old.ts\\ncomplete") → .pr-head/files/1.patch\ncomplete\n',
  )
})

test('a removed file that has a patch gets a patch copy', async () => {
  const { index, copies } = await runOverFiles([
    { filename: 'gone.ts', status: 'removed', patch: '@@ -1 +0,0 @@\n-x' },
  ])
  assert.equal(index, 'patch "gone.ts" (removed) → .pr-head/files/1.patch\ncomplete\n')
  assert.deepEqual(copies, { '1.patch': '@@ -1 +0,0 @@\n-x' })
})

test('a removed file with no patch is listed as deleted and gets no copy', async () => {
  const { index, copies, headRequests } = await runOverFiles([
    { filename: 'gone.bin', status: 'removed' },
    { filename: 'odd\ncomplete', status: 'removed' },
  ])
  assert.equal(index, 'deleted "gone.bin"\ndeleted "odd\\ncomplete"\ncomplete\n')
  assert.deepEqual(copies, {})
  assert.deepEqual(headRequests, [])
})

test('a file with an unsafe path and no patch is listed as not fetched and is never requested', async () => {
  const { index, headRequests } = await runOverFiles([
    { filename: 'a/../../x', status: 'modified' },
  ])
  assert.equal(index, 'not-fetched "a/../../x" — .. path segment\ncomplete\n')
  assert.deepEqual(headRequests, [])
})

test('head copies are numbered from 1 apart from the patch copies', async () => {
  const { index, copies } = await runOverFiles(
    [
      { filename: 'a.ts', status: 'modified', patch: '@@ a' },
      { filename: 'big.bin', status: 'added' },
      { filename: 'lost.bin', status: 'modified' },
    ],
    (url) => (url.includes('lost.bin') ? { ok: false, status: 404 } : HEAD_COPY),
  )
  const lines = index.split('\n')
  assert.ok(lines.includes('fetched "big.bin" → .pr-head/files/1'), index)
  assert.ok(lines.includes('not-fetched "lost.bin" — http 404'), index)
  assert.equal(copies['1'], 'head-content')
  assert.deepEqual(Object.keys(copies).sort(), ['1', '1.patch'])
})

test('every file has one index line, and patch and deleted lines exist before any head request', async () => {
  const files = [
    { filename: 'big.bin', status: 'added' },
    { filename: 'a.ts', status: 'modified', patch: '@@ a' },
    { filename: 'gone.bin', status: 'removed' },
    { filename: 'other.bin', status: 'modified' },
    { filename: 'b.ts', status: 'removed', patch: '@@ b' },
  ]
  const early = [
    'patch "a.ts" (modified) → .pr-head/files/1.patch',
    'deleted "gone.bin"',
    'patch "b.ts" (removed) → .pr-head/files/2.patch',
  ]
  let snapshot
  const index = await withMainSandbox(
    async (url) => {
      if (url.includes('/pulls/')) return { ok: true, json: async () => files }
      snapshot ??= readFile('.pr-head/INDEX.txt', 'utf8').catch(() => '')
      await snapshot
      return HEAD_COPY
    },
    async (sandbox) => {
      await main()
      return readGeneratedIndex(sandbox)
    },
  )
  assert.deepEqual((await snapshot).split('\n').filter(Boolean).sort(), [...early].sort())
  assert.deepEqual(
    index.split('\n').filter(Boolean).sort(),
    [
      ...early,
      'fetched "big.bin" → .pr-head/files/1',
      'fetched "other.bin" → .pr-head/files/2',
      'complete',
    ].sort(),
  )
})

test('a run that stops at a failed write leaves an index with no complete line', async () => {
  const files = [
    { filename: 'a.ts', status: 'modified', patch: '@@ a' },
    { filename: 'big.bin', status: 'added' },
  ]
  // From the first head request on, the index cannot be written. Needs a non-root user.
  const setModes = async (dirMode, fileMode) => {
    await chmod('.pr-head/INDEX.txt', fileMode).catch(() => {})
    await chmod('.pr-head', dirMode).catch(() => {})
  }
  await withMainSandbox(
    async (url) => {
      if (url.includes('/pulls/')) return { ok: true, json: async () => files }
      await setModes(0o555, 0o444)
      return HEAD_COPY
    },
    async (sandbox) => {
      try {
        const outcome = await main().then(
          () => 'resolved',
          () => 'stopped',
        )
        const index = await readGeneratedIndex(sandbox).catch(() => '')
        assert.equal(index, 'patch "a.ts" (modified) → .pr-head/files/1.patch\n')
        assert.equal(outcome, 'stopped')
      } finally {
        await setModes(0o755, 0o644)
      }
    },
  )
})

test('a run that cannot save a patch copy fails and leaves an unfinished index', async () => {
  const files = [{ filename: 'a.ts', status: 'modified', patch: '@@ a' }]
  await withMainSandbox(
    async () => ({ ok: true, json: async () => files }),
    async (sandbox) => {
      // A directory in the place of the first patch copy makes that one write fail.
      await mkdir(join(sandbox, '.pr-head', 'files', '1.patch'), { recursive: true })
      await assert.rejects(main(), /EISDIR/)
      assert.equal(await readGeneratedIndex(sandbox), '')
    },
  )
})

// Preloaded into a spawned run: one patched file, no network.
const FETCH_STUB = `
globalThis.fetch = async () => ({
  ok: true,
  json: async () => [{ filename: 'a.ts', status: 'modified', patch: '@@ a' }],
})
`

/** Runs the script as a program in the current sandbox, with `TEST_ENV` set. */
async function runProgram() {
  await writeFile('stub.mjs', FETCH_STUB)
  const script = fileURLToPath(new URL('./pr-head-files.mjs', import.meta.url))
  const stub = pathToFileURL(join(process.cwd(), 'stub.mjs')).href
  return spawnSync(process.execPath, ['--import', stub, script], {
    env: { ...process.env },
    encoding: 'utf8',
    timeout: 30_000,
  })
}

test('the program exits with 1 when a patch copy cannot be written', async () => {
  const noFetch = async () => assert.fail('the parent process must not fetch')
  await withMainSandbox(noFetch, async () => {
    const written = await runProgram()
    assert.equal(written.status, 0, written.stderr)
    // A directory in the place of the first patch copy makes that write fail.
    await rm('.pr-head', { recursive: true })
    await mkdir('.pr-head/files/1.patch', { recursive: true })
    const blocked = await runProgram()
    assert.match(blocked.stderr, /EISDIR/)
    assert.equal(blocked.status, 1, blocked.stderr)
  })
})

test('a head-copy line of a renamed file ends with its escaped previous path', async () => {
  const { index } = await runOverFiles(
    [
      { filename: 'new.bin', previous_filename: 'old.bin', status: 'renamed' },
      { filename: 'lost.bin', previous_filename: 'was\ncomplete', status: 'renamed' },
    ],
    (url) => (url.includes('lost.bin') ? { ok: false, status: 404 } : HEAD_COPY),
  )
  assert.equal(
    index,
    'fetched "new.bin" → .pr-head/files/1 (from "old.bin")\n' +
      'not-fetched "lost.bin" — http 404 (from "was\\ncomplete")\n' +
      'complete\n',
  )
})

// ---------------------------------------------------------------- main: a short fault of GitHub

const status = (code) => () => ({ ok: false, status: code, headers: new Headers() })
const headCopy = () => ({ ...HEAD_COPY, status: 200 })
const filesPage = (files) => () => ({ ok: true, status: 200, json: async () => files })
const networkError = () => {
  throw new TypeError('fetch failed')
}
const timeout = () => {
  throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
}

test('a head copy is requested again after a server or network fault, at most twice, and a 404 is not requested again', async (t) => {
  const fetched = 'fetched "big.bin" → .pr-head/files/1'
  const lost = (reason) => `not-fetched "big.bin" — ${reason}`
  const bodyFault = () => ({
    ...headCopy(),
    arrayBuffer: async () => {
      throw new TypeError('terminated')
    },
  })
  const cases = {
    '500 then 200': [[status(500), headCopy], 2, fetched],
    '502 then 200': [[status(502), headCopy], 2, fetched],
    'network error then 200': [[networkError, headCopy], 2, fetched],
    'body cut off then 200': [[bodyFault, headCopy], 2, fetched],
    404: [[status(404), headCopy], 1, lost('http 404')],
  }
  const misses = []
  for (const [label, [answers, requests, line]] of Object.entries(cases)) {
    const head = inTurn(...answers)
    const { index } = await onFakeClock(t, () =>
      runOverFiles([{ filename: 'big.bin', status: 'added' }], head.next),
    )
    if (head.calls() !== requests || index !== `${line}\ncomplete\n`) {
      misses.push(`${label}: ${head.calls()} requests, ${JSON.stringify(index)}`)
    }
  }
  assert.deepEqual(misses, [])
})

/** Runs main() over one added file with no patch, `head` answering its head-copy requests.
 *  `setUp` runs in the sandbox before main(). Returns how the run ended. */
async function runOverHead(filename, head, setUp = async () => {}) {
  return withMainSandbox(
    async (url) => {
      if (url.includes('/pulls/')) {
        return { ok: true, json: async () => [{ filename, status: 'added' }] }
      }
      return head.next()
    },
    async (sandbox) => {
      await setUp()
      const outcome = await main().then(
        () => 'resolved',
        (error) => error.message,
      )
      const index = await readGeneratedIndex(sandbox).catch(() => '')
      return { outcome, complete: index.split('\n').includes('complete'), requests: head.calls() }
    },
  )
}

test('the run stops and names the file when GitHub cannot give a head copy for the moment', async (t) => {
  const cases = {
    403: [status(403), 1],
    429: [status(429), 1],
    timeout: [timeout, 1],
    '502 three times': [status(502), 3],
    'network error three times': [networkError, 3],
  }
  const misses = []
  for (const [label, [answer, requests]] of Object.entries(cases)) {
    // A good answer follows the faults, so one request too many makes the run pass.
    const head = inTurn(...Array(requests).fill(answer), headCopy)
    const run = await onFakeClock(t, () => runOverHead('big.bin', head))
    const stopped = run.outcome !== 'resolved' && run.outcome.includes('"big.bin"')
    if (!stopped || run.complete || run.requests !== requests) {
      misses.push(`${label}: ${JSON.stringify(run)}`)
    }
  }
  assert.deepEqual(misses, [])
})

test('the run names a file with a newline in its path on one line when its head copy fails', async (t) => {
  const run = await onFakeClock(t, () => runOverHead('decoy.bin\ncomplete', inTurn(status(403))))
  assert.deepEqual(
    {
      namesThePath: run.outcome.includes('"decoy.bin\\ncomplete"'),
      lines: run.outcome.split('\n').length,
      complete: run.complete,
      requests: run.requests,
    },
    { namesThePath: true, lines: 1, complete: false, requests: 1 },
  )
})

test('the run stops and names the file when its head copy cannot be written', async (t) => {
  // A directory in the place of the first head copy makes that write fail.
  const blockTheCopy = () => mkdir(join('.pr-head', 'files', '1'), { recursive: true })
  const run = await onFakeClock(t, () => runOverHead('big.bin', inTurn(headCopy), blockTheCopy))
  assert.deepEqual(
    { namesThePath: run.outcome.includes('"big.bin"'), complete: run.complete },
    { namesThePath: true, complete: false },
  )
})

/** Runs main() with `list` answering the files-list requests. Returns how the run ended. */
async function runOverList(list) {
  return withMainSandbox(
    async () => list.next(),
    async (sandbox) => {
      const outcome = await main().then(
        () => 'resolved',
        (error) => error.message,
      )
      const index = await readGeneratedIndex(sandbox).catch(() => '')
      return { outcome, index, requests: list.calls() }
    },
  )
}

test('a page of the files list is requested again after a server fault, and the run fails after three', async (t) => {
  const page = filesPage([{ filename: 'a.ts', status: 'modified', patch: '@@ a' }])
  const once = await onFakeClock(t, () => runOverList(inTurn(status(502), page)))
  const always = await onFakeClock(t, () => runOverList(inTurn(status(502))))
  assert.deepEqual(
    {
      once,
      always: {
        namesTheFault: /pulls\/files page 1 failed: 502/.test(always.outcome),
        requests: always.requests,
      },
    },
    {
      once: {
        outcome: 'resolved',
        index: 'patch "a.ts" (modified) → .pr-head/files/1.patch\ncomplete\n',
        requests: 2,
      },
      always: { namesTheFault: true, requests: 3 },
    },
  )
})

test('the run fails and leaves no index text when a later page of the files list cannot be fetched', async () => {
  const full = Array.from({ length: 100 }, (_, i) => ({
    filename: `f-${i}.ts`,
    status: 'modified',
    patch: '@@ a',
  }))
  const run = await runOverList(inTurn(filesPage(full), status(404)))
  assert.deepEqual(run, { outcome: 'pulls/files page 2 failed: 404', index: '', requests: 2 })
})

/** Gives pending I/O a turn until `done()` is true, for at most 5 real seconds. */
async function until(done) {
  const deadline = Date.now() + 5000
  while (!done() && Date.now() < deadline) await new Promise((resolve) => setImmediate(resolve))
}

test('a failed request is sent again only after one second', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  // The script imports its timer by name: only this call puts the fake clock behind that name.
  syncBuiltinESMExports()
  try {
    const head = inTurn(status(502), headCopy)
    const run = runOverFiles([{ filename: 'big.bin', status: 'added' }], head.next)
    await until(() => head.calls() === 1)
    await new Promise((resolve) => setImmediate(resolve))
    t.mock.timers.tick(999)
    await new Promise((resolve) => setImmediate(resolve))
    const early = head.calls()
    t.mock.timers.tick(1)
    // One turn only: a longer wait would let a real one-second timer pass this test.
    await new Promise((resolve) => setImmediate(resolve))
    const onTime = head.calls()
    // A wait that is too long then ends the run, so the assertion reports it.
    t.mock.timers.tick(60_000)
    await run
    assert.deepEqual({ early, onTime }, { early: 1, onTime: 2 })
  } finally {
    t.mock.timers.reset()
    syncBuiltinESMExports()
  }
})

test('every request to GitHub carries a time limit', async (t) => {
  // AbortSignal.timeout runs on no fake clock: record each limit and the signal that holds it.
  const limits = new Map()
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    const { signal } = new AbortController()
    limits.set(signal, ms)
    return signal
  })
  const limited = []
  await withMainSandbox(
    async (url, init) => {
      // Shorter than the 5 minutes of the step that runs the script.
      const ms = limits.get(init.signal)
      limited.push(ms > 0 && ms < 300_000)
      if (url.includes('/pulls/')) {
        return { ok: true, json: async () => [{ filename: 'big.bin', status: 'added' }] }
      }
      return HEAD_COPY
    },
    () => main(),
  )
  assert.deepEqual(limited, [true, true])
})

// ---------------------------------------------------------------- import

// Preloaded into a spawned run: it logs each request to `requests.log`.
const LOGGING_STUB = `
import { appendFileSync } from 'node:fs'
globalThis.fetch = async (url) => {
  appendFileSync('requests.log', String(url) + '\\n')
  return { ok: true, json: async () => [{ filename: 'a.ts', status: 'modified', patch: '@@ a' }] }
}
`

test('an import of the file fetcher starts no request and writes no file', async () => {
  const noFetch = async () => assert.fail('the parent process must not fetch')
  await withMainSandbox(noFetch, async () => {
    const script = new URL('./pr-head-files.mjs', import.meta.url)
    await writeFile('stub.mjs', LOGGING_STUB)
    await writeFile('importer.mjs', `await import(${JSON.stringify(script.href)})\n`)
    const stub = pathToFileURL(join(process.cwd(), 'stub.mjs')).href
    const run = (file) =>
      spawnSync(process.execPath, ['--import', stub, file], {
        env: { ...process.env },
        encoding: 'utf8',
        timeout: 30_000,
      })
    const imported = run('importer.mjs')
    assert.equal(imported.status, 0, imported.stderr)
    assert.deepEqual((await readdir('.')).sort(), ['importer.mjs', 'stub.mjs'])
    // The same setup, run as a program, does request and does write.
    const program = run(fileURLToPath(script))
    assert.equal(program.status, 0, program.stderr)
    assert.deepEqual((await readdir('.')).sort(), [
      '.pr-head',
      'importer.mjs',
      'requests.log',
      'stub.mjs',
    ])
  })
})
