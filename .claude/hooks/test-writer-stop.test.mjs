// Tests for the SubagentStop hook test-writer-stop.mjs. Run: node --test .claude/hooks/test-writer-stop.test.mjs
// Each case builds a throwaway git repo as the hook's stdin `cwd`; the replay script is a stub
// injected through REPLAY_SCRIPT (honoured only when NODE_ENV=test); the hook's own spawn timeout
// is shortened through TEST_WRITER_STOP_TIMEOUT_MS.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), 'test-writer-stop.mjs')
const made = []
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true })
})

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
  })
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}

function write(root, rel, text = 'x\n') {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}

/** Temp git repo with one commit; `files` are untracked test files left for the hook to find. */
function makeRepo(files = ['src/a.test.ts']) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'tws-repo-')))
  made.push(root)
  git(root, 'init', '-q')
  write(root, 'README.md')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'init')
  for (const f of files) write(root, f)
  return root
}

/** Stub replay: records cwd, argv and REPLAY_TIMEOUT_MS, prints `say`, then exits `code` or sleeps. */
function makeStub(code, { sleepMs = 0, say = 'STUB-REPLAY-OUTPUT' } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'tws-stub-'))
  made.push(dir)
  const file = path.join(dir, 'stub.mjs')
  const seen = path.join(dir, 'seen.json')
  writeFileSync(
    file,
    `import { writeFileSync } from 'node:fs'
writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ cwd: process.cwd(), argv: process.argv.slice(2), timeout: process.env.REPLAY_TIMEOUT_MS }))
console.log(${JSON.stringify(say)})
if (${sleepMs}) await new Promise((r) => setTimeout(r, ${sleepMs}))
process.exit(${code})
`,
  )
  return { file, seen: () => JSON.parse(readFileSync(seen, 'utf8')) }
}

const jsonRow = (test_) => ({
  test: test_,
  target: 'src/a.ts',
  find: 'a',
  replace: 'b',
  claim: 'red',
})

/** A test-writer report with a MUTATIONS table and a final json block. */
function report({
  rows = [],
  json = rows.filter((r) => r.verdict !== 'unrun').map((r) => jsonRow(r.test)),
} = {}) {
  const table = rows.map((r) => `${r.test}:1 | mutation | ${r.verdict} | why`).join('\n')
  return `Done.\nMUTATIONS:\n${table}\n\n\`\`\`json\n${JSON.stringify(json)}\n\`\`\`\n`
}

const redRow = (t = 'src/a.test.ts') => ({ test: t, verdict: 'red' })

function runHook(cwd, over = {}, { stub, env = {}, raw } = {}) {
  const input =
    raw ??
    JSON.stringify({
      cwd,
      agent_type: 'test-writer',
      agent_id: 'agent-1',
      agent_transcript_path: '/dev/null',
      last_assistant_message: report({ rows: [redRow()] }),
      stop_hook_active: false,
      ...over,
    })
  const r = spawnSync('node', [HOOK], {
    cwd,
    input,
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      ...(stub ? { REPLAY_SCRIPT: stub.file } : {}),
      ...env,
    },
  })
  if (r.error || r.signal) throw new Error(`NO VERDICT: ${r.error?.message ?? r.signal}`)
  return r
}

const markerOf = (root) => path.join(root, '.claude', 'review-gate.replay-failed')
const counterOf = (root, id) => path.join(root, '.claude', 'replay-attempts', id)
const err = (r) => `${r.stdout}${r.stderr}`

// CONTROL: red
// GROUP: test-writer-stop-always-passes, test-writer-stop-empty-rows-allowed
test('blocks with exit 2 when a changed unit test has no mutation row', () => {
  const root = makeRepo(['src/a.test.ts', 'src/b.test.ts'])
  const r = runHook(root, {}, { stub: makeStub(0) })
  assert.equal(r.status, 2)
  assert.match(err(r), /src\/b\.test\.ts/)
})

// CONTROL: green
// GROUP: test-writer-stop-always-blocks
test('allows with exit 0 when the replay passes', () => {
  const root = makeRepo()
  assert.equal(runHook(root, {}, { stub: makeStub(0) }).status, 0)
})

test('ignores a stop from another agent_type', () => {
  const root = makeRepo()
  const r = runHook(root, { agent_type: 'semantic-reviewer', last_assistant_message: null })
  assert.equal(r.status, 0)
})

// GROUP: test-writer-stop-always-passes
test('blocks when last_assistant_message is null', () => {
  const root = makeRepo()
  assert.equal(runHook(root, { last_assistant_message: null }, { stub: makeStub(0) }).status, 2)
})

// GROUP: test-writer-stop-always-passes
test('blocks when the report has no MUTATIONS: line', () => {
  const root = makeRepo()
  const r = runHook(root, { last_assistant_message: 'all tests written' }, { stub: makeStub(0) })
  assert.equal(r.status, 2)
  assert.match(err(r), /MUTATIONS/)
})

// GROUP: test-writer-stop-always-passes, test-writer-stop-empty-rows-allowed
test('blocks when tests changed and the json block is empty', () => {
  const root = makeRepo()
  const msg = report({ rows: [redRow()], json: [] })
  assert.equal(runHook(root, { last_assistant_message: msg }, { stub: makeStub(0) }).status, 2)
})

// GROUP: test-writer-stop-always-passes, test-writer-stop-empty-rows-allowed
test('blocks on `none in scope` when tests changed', () => {
  const root = makeRepo()
  const msg = 'MUTATIONS: none in scope\n\n```json\n[]\n```\n'
  assert.equal(runHook(root, { last_assistant_message: msg }, { stub: makeStub(0) }).status, 2)
})

// GROUP: test-writer-stop-always-passes
test('blocks when a changed unit test has no json row', () => {
  const root = makeRepo(['src/a.test.ts', 'src/b.test.ts'])
  const msg = report({
    rows: [redRow('src/a.test.ts'), redRow('src/b.test.ts')],
    json: [jsonRow('src/a.test.ts')],
  })
  const r = runHook(root, { last_assistant_message: msg }, { stub: makeStub(0) })
  assert.equal(r.status, 2)
  assert.match(err(r), /src\/b\.test\.ts/)
})

// GROUP: test-writer-stop-always-passes, test-writer-stop-unit-unrun-allowed
test('blocks an unrun row on a .test.ts unit path', () => {
  const root = makeRepo(['src/a.test.ts', 'src/b.test.ts'])
  const msg = report({
    rows: [redRow('src/a.test.ts'), { test: 'src/b.test.ts', verdict: 'unrun' }],
    json: [jsonRow('src/a.test.ts'), jsonRow('src/b.test.ts')],
  })
  assert.equal(runHook(root, { last_assistant_message: msg }, { stub: makeStub(0) }).status, 2)
})

// GROUP: test-writer-stop-always-blocks, test-writer-stop-unit-unrun-allowed
test('allows an unrun row on a .integration.test.ts path', () => {
  const root = makeRepo(['src/a.test.ts', 'src/db.integration.test.ts'])
  const msg = report({
    rows: [redRow('src/a.test.ts'), { test: 'src/db.integration.test.ts', verdict: 'unrun' }],
    json: [jsonRow('src/a.test.ts')],
  })
  assert.equal(runHook(root, { last_assistant_message: msg }, { stub: makeStub(0) }).status, 0)
})

test('does not require a row for a redteam test', () => {
  const root = makeRepo(['src/a.test.ts', 'apps/web/e2e/redteam/x.test.ts'])
  assert.equal(runHook(root, {}, { stub: makeStub(0) }).status, 0)
})

test('runs the replay from the root with --from-report and a bounded REPLAY_TIMEOUT_MS', () => {
  const root = makeRepo(['src/a.test.ts', 'src/b.test.ts'])
  const stub = makeStub(0)
  const msg = report({ rows: [redRow('src/a.test.ts'), redRow('src/b.test.ts')] })
  assert.equal(runHook(root, { last_assistant_message: msg }, { stub }).status, 0)
  const seen = stub.seen()
  assert.equal(realpathSync(seen.cwd), root)
  assert.equal(seen.argv[0], '--from-report')
  // 2 rows + 2 baselines: min(90000, floor(450000 / 4))
  assert.equal(seen.timeout, '90000')
})

test('shrinks REPLAY_TIMEOUT_MS as rows grow', () => {
  const files = Array.from({ length: 4 }, (_, i) => `src/f${i}.test.ts`)
  const root = makeRepo(files)
  const stub = makeStub(0)
  const msg = report({ rows: files.map((f) => redRow(f)) })
  assert.equal(runHook(root, { last_assistant_message: msg }, { stub }).status, 0)
  // 4 rows + 4 baselines: floor(450000 / 8)
  assert.equal(stub.seen().timeout, '56250')
})

// GROUP: test-writer-stop-always-blocks, test-writer-stop-marker-not-written
test('a passing replay deletes this checkout marker and this agent counter', () => {
  const root = makeRepo()
  write(root, '.claude/review-gate.replay-failed', JSON.stringify({ toplevel: root }))
  write(root, '.claude/replay-attempts/agent-1', '2')
  assert.equal(runHook(root, {}, { stub: makeStub(0) }).status, 0)
  assert.equal(existsSync(markerOf(root)), false)
  assert.equal(existsSync(counterOf(root, 'agent-1')), false)
})

test('a passing replay leaves a marker that names another checkout', () => {
  const root = makeRepo()
  write(root, '.claude/review-gate.replay-failed', JSON.stringify({ toplevel: '/elsewhere/wt' }))
  assert.equal(runHook(root, {}, { stub: makeStub(0) }).status, 0)
  assert.equal(existsSync(markerOf(root)), true)
})

// GROUP: test-writer-stop-always-passes
test('blocks with the replay output when the replay exits 1', () => {
  const root = makeRepo()
  const r = runHook(root, {}, { stub: makeStub(1) })
  assert.equal(r.status, 2)
  assert.match(err(r), /STUB-REPLAY-OUTPUT/)
})

// GROUP: test-writer-stop-always-passes
test('blocks with the replay output when the replay exits 2', () => {
  const root = makeRepo()
  const r = runHook(root, {}, { stub: makeStub(2) })
  assert.equal(r.status, 2)
  assert.match(err(r), /STUB-REPLAY-OUTPUT/)
})

// GROUP: test-writer-stop-always-passes, test-writer-stop-counter-skip
test('counts a replay that outlives the hook timeout as a failed attempt', () => {
  const root = makeRepo()
  const r = runHook(
    root,
    {},
    { stub: makeStub(0, { sleepMs: 20_000 }), env: { TEST_WRITER_STOP_TIMEOUT_MS: '1500' } },
  )
  assert.equal(r.status, 2)
  assert.equal(readFileSync(counterOf(root, 'agent-1'), 'utf8').trim(), '1')
})

// GROUP: test-writer-stop-counter-skip, test-writer-stop-marker-not-written, test-writer-stop-always-blocks
test('allows on the 3rd failed stop and writes a marker naming the toplevel', () => {
  const root = makeRepo()
  const stub = makeStub(1)
  assert.equal(runHook(root, {}, { stub }).status, 2)
  assert.equal(runHook(root, {}, { stub }).status, 2)
  assert.equal(existsSync(markerOf(root)), false)
  assert.equal(runHook(root, {}, { stub }).status, 0)
  const marker = JSON.parse(readFileSync(markerOf(root), 'utf8'))
  assert.equal(marker.toplevel, root)
  assert.equal(marker.agent_id, 'agent-1')
  assert.equal(typeof marker.branch, 'string')
  assert.match(marker.output, /STUB-REPLAY-OUTPUT/)
})

// GROUP: test-writer-stop-counter-skip
test('keeps failure counters separate per agent_id', () => {
  const root = makeRepo()
  const stub = makeStub(1)
  runHook(root, { agent_id: 'agent-A' }, { stub })
  runHook(root, { agent_id: 'agent-A' }, { stub })
  assert.equal(runHook(root, { agent_id: 'agent-B' }, { stub }).status, 2)
  assert.equal(existsSync(markerOf(root)), false)
})

// GROUP: test-writer-stop-marker-not-written, test-writer-stop-always-blocks
test('stdin without agent_id allows and writes a marker', () => {
  const root = makeRepo()
  const r = runHook(root, {}, { raw: '{}' })
  assert.equal(r.status, 0)
  assert.equal(existsSync(markerOf(root)), true)
})

// GROUP: test-writer-stop-marker-not-written, test-writer-stop-always-blocks
test('unparseable stdin allows and writes a marker', () => {
  const root = makeRepo()
  const r = runHook(root, {}, { raw: 'not json' })
  assert.equal(r.status, 0)
  assert.equal(existsSync(markerOf(root)), true)
})
