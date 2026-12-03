// Tests for replay-mutation-rows.mjs. Run: node --test .claude/hooks/replay-mutation-rows.test.mjs
// Each case builds a throwaway git repo with a node:test suite, runs the grader with cwd = that
// repo and TMPDIR = an owned dir (so scratch worktree cleanup is observable).
// Vitest dispatch is covered by live acceptance (no vitest in a temp repo).
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = path.join(HERE, 'replay-mutation-rows.mjs')
const made = []
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true })
})

const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' })
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}

const ADD = 'export function add(a, b) {\n  return a + b\n}\n'
const ADD_TEST =
  "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { add } from './add.mjs'\ntest('adds', () => assert.equal(add(2, 3), 5))\n"

function write(root, rel, text) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}

function makeRepo(files = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'replay-repo-'))
  const scratch = mkdtempSync(path.join(tmpdir(), 'replay-scratch-'))
  const aux = mkdtempSync(path.join(tmpdir(), 'replay-aux-'))
  made.push(root, scratch, aux)
  git(root, 'init', '-q')
  git(root, 'config', 'user.email', 't@t')
  git(root, 'config', 'user.name', 't')
  const all = { 'src/add.mjs': ADD, 'src/add.test.mjs': ADD_TEST, ...files }
  for (const [rel, text] of Object.entries(all)) write(root, rel, text)
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'init')
  git(root, 'update-ref', 'refs/remotes/origin/master', 'HEAD')
  return { root, scratch, aux }
}

const row = (o = {}) => ({
  test: 'src/add.test.mjs',
  target: 'src/add.mjs',
  find: 'a + b',
  replace: 'a - b',
  claim: 'red',
  ...o,
})

const fence = (rows) => `\`\`\`json\n${JSON.stringify(rows)}\n\`\`\``

/** Replay `rows` (or a raw message body) through --from-capture against a snapshot of the working tree. */
function run(repo, rows, { raw, env = {}, script = SCRIPT } = {}) {
  return runCapture(
    repo,
    { ref: snapshot(repo), message: `Findings.\n\nMUTATIONS: table\n\n${raw ?? fence(rows)}\n` },
    { env, script },
  )
}

const lines = (out, kind) => out.split('\n').filter((l) => l.startsWith(kind))

test('claimed red that goes red is OK with exit 0', () => {
  const repo = makeRepo()
  const r = run(repo, [row()])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
})

test('claimed red that stays green is a MISMATCH with exit 1', () => {
  const repo = makeRepo()
  const r = run(repo, [row({ replace: 'b + a' })])
  assert.equal(r.status, 1, r.out)
  assert.equal(lines(r.out, 'MISMATCH').length, 1, r.out)
})

test('claimed green on a file that goes red is ungraded with the per-file warning and exit 0', () => {
  const repo = makeRepo()
  const r = run(repo, [row({ claim: 'green' })])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'MISMATCH').length, 0, r.out)
  assert.match(
    r.out,
    /^WARNING: row 1 green claim not gradable per test \(another test in src\/add\.test\.mjs went red\) \u2014 ungraded/m,
    r.out,
  )
})

test('a find absent from the target is a FAULT with exit 2', () => {
  const repo = makeRepo()
  const r = run(repo, [row({ find: 'no such text' })])
  assert.equal(r.status, 2, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 1, r.out)
})

test('a find present twice in the target is a FAULT with exit 2', () => {
  const repo = makeRepo({ 'src/add.mjs': `${ADD}// a + b\n` })
  const r = run(repo, [row()])
  assert.equal(r.status, 2, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 1, r.out)
})

test('a replace containing $& is applied literally', () => {
  const repo = makeRepo({
    'src/tag.mjs': "export const tag = 'old'\n",
    'src/tag.test.mjs':
      "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { tag } from './tag.mjs'\ntest('tag', () => assert.equal(tag, 'old'))\n",
  })
  const r = run(repo, [
    row({ test: 'src/tag.test.mjs', target: 'src/tag.mjs', find: 'old', replace: '$&' }),
  ])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
})

test('a replay script under a path with a space still runs', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'replay spaced '))
  made.push(dir)
  for (const f of ['replay-mutation-rows.mjs', 'run-mutations.mjs']) {
    writeFileSync(path.join(dir, f), readFileSync(path.join(HERE, f)))
  }
  const repo = makeRepo()
  const r = run(repo, [row({ replace: 'b + a' })], {
    script: path.join(dir, 'replay-mutation-rows.mjs'),
  })
  assert.equal(r.status, 1, r.out)
  assert.equal(lines(r.out, 'MISMATCH').length, 1, r.out)
})

test('a suite red at baseline leaves its rows ungraded with a warning and exit 0', () => {
  const repo = makeRepo({ 'src/add.mjs': 'export function add(a, b) {\n  return a * b + 1\n}\n' })
  const r = run(repo, [row({ find: 'a * b + 1', replace: 'a + b' })])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
  assert.match(
    r.out,
    /^WARNING: src\/add\.test\.mjs baseline (red|broken) \u2014 rows ungraded/m,
    r.out,
  )
})

test('the baseline-red warning is printed once for a test file with two rows', () => {
  const repo = makeRepo({ 'src/add.mjs': 'export function add(a, b) {\n  return a * b + 1\n}\n' })
  const r = run(repo, [
    row({ find: 'a * b + 1', replace: 'a + b' }),
    row({ find: 'a * b + 1', replace: 'a - b' }),
  ])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'WARNING: src/add.test.mjs baseline').length, 1, r.out)
})

test('no graded row prints WARNING: no row graded', () => {
  const repo = makeRepo({ 'src/add.mjs': 'export function add(a, b) {\n  return a * b + 1\n}\n' })
  const r = run(repo, [row({ find: 'a * b + 1', replace: 'a + b' })])
  assert.equal(r.status, 0, r.out)
  assert.match(r.out, /^WARNING: no row graded/m, r.out)
})

test('a false claim on a green file still exits 1 beside a baseline-red file', () => {
  const repo = makeRepo({
    'src/bad.mjs': 'export function bad(a, b) {\n  return a * b + 1\n}\n',
    'src/bad.test.mjs':
      "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { bad } from './bad.mjs'\ntest('bad', () => assert.equal(bad(2, 3), 5))\n",
  })
  const r = run(repo, [
    row({ test: 'src/bad.test.mjs', target: 'src/bad.mjs', find: 'a * b + 1', replace: 'a - b' }),
    row({ replace: 'b + a' }),
  ])
  assert.equal(r.status, 1, r.out)
  assert.equal(lines(r.out, 'MISMATCH').length, 1, r.out)
  assert.doesNotMatch(r.out, /no row graded/, r.out)
})

test('the SUMMARY line carries graded and ungraded counts', () => {
  const repo = makeRepo({ 'src/db.integration.test.ts': '// integration\n' })
  const r = run(repo, [row(), row({ test: 'src/db.integration.test.ts' })])
  assert.equal(r.status, 0, r.out)
  assert.match(r.out, /^SUMMARY .*graded=1 ungraded=1/m, r.out)
})

test('the baseline runs once for a test file shared by two rows', () => {
  const counter = path.join(tmpdir(), `replay-count-${process.pid}-${Date.now()}`)
  made.push(counter)
  const repo = makeRepo({
    'src/add.test.mjs': `import { appendFileSync } from 'node:fs'\nappendFileSync(${JSON.stringify(counter)}, 'x\\n')\n${ADD_TEST}`,
  })
  const r = run(repo, [row(), row({ replace: 'a * b' })])
  assert.equal(r.status, 0, r.out)
  assert.equal(
    readFileSync(counter, 'utf8').trim().split('\n').length,
    3,
    'baseline + 2 mutated runs',
  )
})

test('an integration test row and a .test.sh row are ungraded with a warning and exit 0', () => {
  const repo = makeRepo({
    'src/db.integration.test.ts': '// integration\n',
    'src/run.test.sh': '#!/bin/sh\nexit 0\n',
  })
  const r = run(repo, [
    row({ test: 'src/db.integration.test.ts' }),
    row({ test: 'src/run.test.sh' }),
  ])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
  assert.equal(lines(r.out, 'WARNING:').filter((l) => /not replayable/.test(l)).length, 2, r.out)
  assert.match(
    r.out,
    /^WARNING: src\/db\.integration\.test\.ts not replayable \(.+\) \u2014 row ungraded/m,
    r.out,
  )
})

test('a target and test in different workspace packages is ungraded with a warning and exit 0', () => {
  const repo = makeRepo({
    'packages/a/package.json': '{"name":"@t/a"}\n',
    'packages/b/package.json': '{"name":"@t/b"}\n',
    'packages/a/x.test.mjs': ADD_TEST.replace('./add.mjs', '../b/add.mjs'),
    'packages/b/add.mjs': ADD,
  })
  const r = run(repo, [row({ test: 'packages/a/x.test.mjs', target: 'packages/b/add.mjs' })])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
  assert.ok(lines(r.out, 'WARNING:').length >= 1, r.out)
})

test('malformed json in the report is a FAULT with exit 2', () => {
  const repo = makeRepo()
  const r = run(repo, null, { raw: '```json\n[{"test":\n```' })
  assert.equal(r.status, 2, r.out)
  assert.match(lines(r.out, 'FAULT')[0] ?? '', /malformed/, r.out)
  assert.match(r.out, /^SUMMARY ok=\d+ mismatch=\d+ fault=1\b/m, r.out)
})

// GROUP: replay-malformed-row-throws
for (const [name, raw, reason] of [
  [
    'a missing field',
    `\`\`\`json\n${JSON.stringify([{ test: 'src/add.test.mjs', target: 'src/add.mjs', find: 'a + b', claim: 'red' }])}\n\`\`\``,
    /replace/,
  ],
  ['a bad claim', `\`\`\`json\n${JSON.stringify([row({ claim: 'unrun' })])}\n\`\`\``, /claim/],
  [
    'a test title instead of a test file path',
    `\`\`\`json\n${JSON.stringify([row({ test: 'adds two numbers' })])}\n\`\`\``,
    /test/,
  ],
  [
    'a non-test file as the test',
    `\`\`\`json\n${JSON.stringify([row({ test: 'src/add.mjs' })])}\n\`\`\``,
    /test/,
  ],
  ['a non-string field', `\`\`\`json\n${JSON.stringify([row({ find: 7 })])}\n\`\`\``, /find/],
  [
    'an invalid claim and find equal to replace',
    `\`\`\`json\n${JSON.stringify([row({ claim: 'survived', replace: 'a + b' })])}\n\`\`\``,
    /claim/,
  ],
]) {
  test(`${name} in the report leaves that row ungraded with a warning and exit 0`, () => {
    const repo = makeRepo()
    const r = run(repo, null, { raw })
    assert.equal(r.status, 0, r.out)
    assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
    const w = lines(r.out, 'WARNING: row 1 malformed')
    assert.equal(w.length, 1, r.out)
    assert.match(w[0], reason, r.out)
    assert.match(w[0], / \u2014 ungraded$/, r.out)
  })
}

// GROUP: replay-malformed-row-throws
test('a malformed row beside a MISMATCH row still exits 1', () => {
  const repo = makeRepo()
  const r = run(repo, [row({ claim: 'unrun' }), row({ replace: 'b + a' })])
  assert.equal(r.status, 1, r.out)
  assert.equal(lines(r.out, 'MISMATCH').length, 1, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
  assert.match(r.out, /^WARNING: row 1 malformed/m, r.out)
})

test('a malformed row beside a good row leaves the good row graded', () => {
  const repo = makeRepo()
  const r = run(repo, [row({ test: 'a title' }), row()])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
  assert.match(r.out, /^WARNING: row 1 malformed/m, r.out)
})

test('the cap of 15 counts raw rows, so a malformed row among them leaves 14 graded', () => {
  const repo = makeRepo()
  const r = run(repo, [row({ claim: 'unrun' }), ...Array.from({ length: 15 }, () => row())])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 14, r.out)
  assert.match(r.out, /^WARNING: 1 rows? over the cap of 15 ungraded/m, r.out)
})

test('a report whose only rows are malformed passes with the warning and a summary', () => {
  const repo = makeRepo()
  const r = run(repo, [row({ claim: 'unrun' })])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 0, r.out)
  assert.match(r.out, /^SUMMARY .*graded=0 ungraded=1/m, r.out)
  assert.deepEqual(readdirSync(repo.scratch), [], 'scratch dir left entries behind')
})

test('an untracked test file in the main checkout is replayed', () => {
  const repo = makeRepo()
  write(repo.root, 'src/new.test.mjs', ADD_TEST.replace("'adds'", "'adds new'"))
  const r = run(repo, [row({ test: 'src/new.test.mjs' })])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
})

test('a timed-out run is ungraded with a warning, never a MISMATCH or FAULT', () => {
  const repo = makeRepo({
    'src/slow.mjs': "export const mode = 'fast'\n",
    'src/slow.test.mjs':
      "import { test } from 'node:test'\nimport { mode } from './slow.mjs'\ntest('slow', async () => {\n  if (mode === 'slow') await new Promise((r) => setTimeout(r, 60000))\n})\n",
  })
  const r = run(
    repo,
    [row({ test: 'src/slow.test.mjs', target: 'src/slow.mjs', find: "'fast'", replace: "'slow'" })],
    {
      env: { REPLAY_TIMEOUT_MS: '2000' },
    },
  )
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'MISMATCH').length, 0, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
  assert.match(
    r.out,
    /^WARNING: src\/slow\.test\.mjs not replayable \(.+\) \u2014 row ungraded/m,
    r.out,
  )
  assert.doesNotMatch(r.out, /baseline/, r.out)
})

test('mixed MISMATCH and FAULT rows exit 2', () => {
  const repo = makeRepo()
  const r = run(repo, [row({ replace: 'b + a' }), row({ find: 'no such text' })])
  assert.equal(r.status, 2, r.out)
  assert.equal(lines(r.out, 'MISMATCH').length, 1, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 1, r.out)
})

test('the main checkout target stays byte-identical and the scratch worktree is removed', () => {
  const repo = makeRepo()
  const before = readFileSync(path.join(repo.root, 'src/add.mjs'))
  const r = run(repo, [row(), row({ replace: 'b + a' })])
  assert.equal(r.status, 1, r.out)
  assert.ok(readFileSync(path.join(repo.root, 'src/add.mjs')).equals(before))
  assert.deepEqual(readdirSync(repo.scratch), [], 'scratch dir left entries behind')
  assert.equal(git(repo.root, 'worktree', 'list').trim().split('\n').length, 1)
  assert.ok(existsSync(SCRIPT))
})

// --from-capture: replays against the snapshot ref recorded by test-writer-capture.mjs.
const NEW_TEST = ADD_TEST.replace("'adds'", "'adds new'")

/** Snapshot commit (parent HEAD) of the working tree, via a temp index; repo index and HEAD untouched. */
function snapshot(repo) {
  const idx = path.join(repo.aux, 'snap-index')
  const env = { ...process.env, GIT_INDEX_FILE: idx }
  const g = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo.root,
      encoding: 'utf8',
      env,
    })
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`)
    return r.stdout.trim()
  }
  g('read-tree', 'HEAD')
  g('add', '-A')
  const tree = g('write-tree')
  const ref = g('commit-tree', tree, '-p', 'HEAD', '-m', 'snapshot')
  rmSync(idx, { force: true })
  return ref
}

function runCapture(repo, capture, { env = {}, script = SCRIPT } = {}) {
  const f = path.join(repo.aux, 'capture.json')
  writeFileSync(f, JSON.stringify({ toplevel: repo.root, agent_id: 'a1', ...capture }))
  const r = spawnSync('node', [script, '--from-capture', f], {
    cwd: repo.root,
    encoding: 'utf8',
    env: { ...process.env, TMPDIR: repo.scratch, ...env },
    timeout: 240_000,
  })
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` }
}

test('--from-capture replays against the snapshot ref, not the working tree', () => {
  const repo = makeRepo()
  write(repo.root, 'src/new.test.mjs', NEW_TEST)
  const ref = snapshot(repo)
  write(repo.root, 'src/add.mjs', 'export const add = (a, b) => a * b\n')
  const r = runCapture(repo, {
    ref,
    message: `Findings.\n\nMUTATIONS: table\n\n${fence([row({ test: 'src/new.test.mjs' })])}\n`,
  })
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
})

test('--from-capture with an error warns naming the capture and exits 0', () => {
  const repo = makeRepo()
  const r = runCapture(repo, { error: 'no report found' })
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
  assert.match(lines(r.out, 'WARNING:')[0] ?? '', /capture failed/, r.out)
})

test('--from-capture with no message or ref warns and exits 0', () => {
  const repo = makeRepo()
  const r = runCapture(repo, {})
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
  assert.ok(lines(r.out, 'WARNING:').length >= 1, r.out)
})

test('a snapshot ref that no longer resolves warns and exits 0', () => {
  const repo = makeRepo()
  const r = runCapture(repo, { ref: 'f'.repeat(40), message: `x\n${fence([row()])}\n` })
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
  assert.ok(lines(r.out, 'WARNING:').length >= 1, r.out)
})

test('--from-capture: a test with a non-ASCII name is replayed', () => {
  const repo = makeRepo()
  const name = 'src/\u00fcn\u00ef.test.mjs'
  write(repo.root, name, NEW_TEST)
  const r = run(repo, [row({ test: name })])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
})

test('--from-capture: a test in a spaced nested directory is replayed', () => {
  const repo = makeRepo()
  const name = 'packages/a/sub dir/spaced add.test.mjs'
  write(repo.root, 'packages/a/package.json', '{"name":"@t/a"}\n')
  write(repo.root, 'packages/a/sub dir/add.mjs', ADD)
  write(repo.root, name, NEW_TEST)
  const r = run(repo, [row({ test: name, target: 'packages/a/sub dir/add.mjs' })])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
})

test('a mutation that breaks the module load is ungraded with a warning, never red', () => {
  const repo = makeRepo()
  const r = run(repo, [row({ replace: ')))' })])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 0, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
  assert.match(lines(r.out, 'WARNING:').join('\n'), /broke the module/, r.out)
})

for (const [name, over] of [
  ['a parent segment in the target', () => ({ target: '../replay-outside.mjs' })],
  ['a parent segment in the test', () => ({ test: 'src/../src/add.test.mjs' })],
  ['an absolute target', (repo) => ({ target: path.join(repo.root, 'src/add.mjs') })],
  ['a node_modules segment in the target', () => ({ target: 'node_modules/pkg/add.mjs' })],
]) {
  test(`${name} is a FAULT with exit 2`, () => {
    const repo = makeRepo({ 'node_modules/pkg/add.mjs': ADD })
    write(path.dirname(repo.root), 'replay-outside.mjs', ADD)
    write(repo.scratch, 'replay-outside.mjs', ADD)
    write(path.join(repo.scratch, 'x'), 'replay-outside.mjs', ADD)
    const r = run(repo, [row(over(repo))])
    assert.equal(r.status, 2, r.out)
    assert.equal(lines(r.out, 'FAULT').length, 1, r.out)
    assert.equal(lines(r.out, 'OK').length, 0, r.out)
  })
}

test('a json test in file:line form is replayed', () => {
  const repo = makeRepo()
  const r = run(repo, [row({ test: 'src/add.test.mjs:4' })])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
})

test('a json test in file:line:col form is replayed', () => {
  const repo = makeRepo()
  const r = run(repo, [row({ test: 'src/add.test.mjs:12:5' })])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
})

test('with two fenced json blocks the last one is used', () => {
  const repo = makeRepo()
  const bad = JSON.stringify([row({ find: 'no such text' })])
  const good = JSON.stringify([row()])
  const r = run(repo, null, {
    raw: `\`\`\`json\n${bad}\n\`\`\`\n\nlater:\n\n\`\`\`json\n${good}\n\`\`\``,
  })
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
})

test('an exhausted budget warns, exits 0 and leaves no worktree', () => {
  const repo = makeRepo()
  const r = run(repo, [row(), row({ replace: 'a * b' })], { env: { REPLAY_BUDGET_MS: '1' } })
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
  assert.match(r.out, /^WARNING: replay budget \(.+ s\) exhausted \u2014 \d+ rows ungraded/m, r.out)
  assert.equal(git(repo.root, 'worktree', 'list').trim().split('\n').length, 1)
  assert.deepEqual(readdirSync(repo.scratch), [], 'scratch dir left entries behind')
})

function staleWorktree(repo, name, ageMs) {
  const holder = path.join(repo.scratch, name)
  mkdirSync(holder, { recursive: true })
  git(repo.root, 'worktree', 'add', '-q', '--detach', path.join(holder, 'wt'), 'HEAD')
  const t = new Date(Date.now() - ageMs)
  utimesSync(holder, t, t)
  return holder
}

test('a stale replay-wt worktree is swept and a fresh sibling is not', () => {
  const repo = makeRepo()
  const stale = staleWorktree(repo, 'replay-wt-stale', 3_600_000)
  const fresh = staleWorktree(repo, 'replay-wt-fresh', 0)
  const r = run(repo, [row()], { env: { REPLAY_BUDGET_MS: '5000' } })
  assert.equal(r.status, 0, r.out)
  assert.equal(existsSync(stale), false, 'stale holder survived')
  assert.equal(existsSync(path.join(fresh, 'wt')), true, 'fresh sibling was swept')
  const wts = git(repo.root, 'worktree', 'list', '--porcelain')
  assert.ok(!wts.includes('replay-wt-stale'), wts)
  assert.ok(wts.includes('replay-wt-fresh'), wts)
})

test('a stale worktree whose holder is gone does not stop the sweep of the next stale entry', () => {
  const repo = makeRepo()
  const gone = staleWorktree(repo, 'replay-wt-gone', 3_600_000)
  const stale = staleWorktree(repo, 'replay-wt-stale', 3_600_000)
  rmSync(gone, { recursive: true, force: true })
  const r = run(repo, [row()], { env: { REPLAY_BUDGET_MS: '5000' } })
  assert.equal(r.status, 0, r.out)
  assert.equal(existsSync(stale), false, 'stale holder after the missing one survived')
  const wts = git(repo.root, 'worktree', 'list', '--porcelain')
  assert.ok(!wts.includes('replay-wt-gone'), `prune did not run: ${wts}`)
  assert.ok(!wts.includes('replay-wt-stale'), wts)
})

// D1: a report with no json rows has nothing to verify.
for (const [name, body] of [
  ['prose only', 'Done. Nothing to report.'],
  ['a MUTATIONS: none line', 'MUTATIONS: none in scope'],
  ['an empty json array', fence([])],
]) {
  test(`a report with ${name} exits 0 with no FAULT and warns of no claims`, () => {
    const repo = makeRepo()
    write(repo.root, 'src/new.test.mjs', NEW_TEST)
    const r = run(repo, null, { raw: body })
    assert.equal(r.status, 0, r.out)
    assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
    assert.match(
      r.out,
      /^WARNING: test-writer made no mutation claims for .* \u2014 nothing replayed/m,
      r.out,
    )
  })
}

// W1: a json block whose body is `none` means no claims.
for (const [name, body] of [
  ['none', 'none'],
  ['None with trailing space', 'None '],
  ['NONE', 'NONE'],
]) {
  test(`a report ending in a json fence with body ${name} exits 0 with no FAULT and warns of no claims`, () => {
    const repo = makeRepo()
    const r = run(repo, null, { raw: `\`\`\`json\n${body}\n\`\`\`` })
    assert.equal(r.status, 0, r.out)
    assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
    assert.match(
      r.out,
      /^WARNING: test-writer made no mutation claims for .* \u2014 nothing replayed/m,
      r.out,
    )
  })
}

test('a good array followed by a trailing none fence yields no rows and no FAULT', () => {
  const repo = makeRepo()
  const r = run(repo, null, { raw: `${fence([row()])}\n\nlater:\n\n\`\`\`json\nnone\n\`\`\`` })
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 0, r.out)
  assert.match(r.out, /^WARNING: test-writer made no mutation claims/m, r.out)
})

test('a changed test with no row is not a FAULT', () => {
  const repo = makeRepo()
  write(repo.root, 'src/new.test.mjs', NEW_TEST)
  const r = run(repo, [row()])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
})

// G10: a json fence is parsed even when the report is otherwise empty.
for (const [name, body] of [
  ['a malformed block after a none line', 'MUTATIONS: none in scope\n\n```json\n[{"test":\n```'],
  [
    'a malformed last block after a good one',
    `${fence([row()])}\n\nlater:\n\n\`\`\`json\n[{"test":\n\`\`\``,
  ],
]) {
  test(`${name} is a FAULT with exit 2`, () => {
    const repo = makeRepo()
    const r = run(repo, null, { raw: body })
    assert.equal(r.status, 2, r.out)
    assert.ok(lines(r.out, 'FAULT').length >= 1, r.out)
    assert.match(r.out, /^SUMMARY ok=\d+ mismatch=\d+ fault=1\b/m, r.out)
  })
}

// GROUP: replay-non-array-block-not-skipped
test('a report whose only json block is an object exits 0 with the non-array and no-claims warnings', () => {
  const repo = makeRepo()
  const r = run(repo, null, { raw: '```json\n{"test": "src/add.test.mjs"}\n```' })
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
  assert.match(r.out, /^WARNING: ignored a non-array json block/m, r.out)
  assert.match(
    r.out,
    /^WARNING: test-writer made no mutation claims for .* \u2014 nothing replayed/m,
    r.out,
  )
})

// GROUP: replay-non-array-block-not-skipped
test('an earlier array block is graded behind a later object block', () => {
  const repo = makeRepo()
  const r = run(repo, null, {
    raw: `${fence([row()])}\n\nlater:\n\n\`\`\`json\n{"note": "x"}\n\`\`\``,
  })
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
  assert.match(r.out, /^WARNING: ignored a non-array json block/m, r.out)
})

// G3: a row cannot mutate a test file or replace text with itself.
for (const [name, over] of [
  ['find equal to replace', { replace: 'a + b' }],
  ['a .test.mjs target', { target: 'src/add.test.mjs', find: 'adds', replace: 'adds x' }],
  ['a .spec.mjs target', { target: 'src/x.spec.mjs', find: "'alpha'", replace: "'beta'" }],
]) {
  test(`a row with ${name} is a FAULT with exit 2`, () => {
    const repo = makeRepo({ 'src/x.spec.mjs': "export const one = 'alpha'\n" })
    const r = run(repo, [row(over)])
    assert.equal(r.status, 2, r.out)
    assert.equal(lines(r.out, 'FAULT').length, 1, r.out)
    assert.equal(lines(r.out, 'OK').length, 0, r.out)
    assert.equal(lines(r.out, 'MISMATCH').length, 0, r.out)
    assert.match(r.out, /^SUMMARY ok=\d+ mismatch=\d+ fault=1\b/m, r.out)
  })
}

// Cap: at most 15 rows.
test('rows past 15 are ungraded with a warning and the first 15 are graded', () => {
  const repo = makeRepo()
  const r = run(
    repo,
    Array.from({ length: 17 }, () => row()),
  )
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 15, r.out)
  assert.match(r.out, /^WARNING: 2 rows over the cap of 15 ungraded/m, r.out)
})

// GROUP: replay-ungraded-is-fault
test('an exhausted budget with a graded MISMATCH still exits 1', () => {
  const repo = makeRepo({
    'src/slow.mjs': "export const mode = 'fast'\n",
    'src/slow.test.mjs':
      "import { test } from 'node:test'\nimport { mode } from './slow.mjs'\ntest('slow', async () => {\n  if (mode === 'slow') {\n    await new Promise((r) => setTimeout(r, 6000))\n    throw new Error('red after the budget')\n  }\n})\n",
  })
  const r = run(
    repo,
    [
      row({ replace: 'b + a' }),
      row({ test: 'src/slow.test.mjs', target: 'src/slow.mjs', find: "'fast'", replace: "'slow'" }),
      row({ replace: 'a * b' }),
    ],
    { env: { REPLAY_BUDGET_MS: '4000' } },
  )
  assert.equal(r.status, 1, r.out)
  assert.equal(lines(r.out, 'MISMATCH').length, 1, r.out)
  assert.match(r.out, /replay budget \(4 s\) exhausted \u2014 1 rows ungraded/, r.out)
})

// G5: a timed-out runner's whole process group dies.
function alive(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    return stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) !== 'Z'
  } catch {
    return false
  }
}

test('a timed-out run kills the grandchild its runner left sleeping, and leaves no replay-wt', async () => {
  const pidFile = path.join(tmpdir(), `replay-gc-${process.pid}-${Date.now()}`)
  made.push(pidFile)
  const repo = makeRepo({
    'src/slow.mjs': "export const mode = 'fast'\n",
    'src/slow.test.mjs': [
      "import { spawn } from 'node:child_process'",
      "import { writeFileSync } from 'node:fs'",
      "import { test } from 'node:test'",
      "import { mode } from './slow.mjs'",
      "test('slow', async () => {",
      "  if (mode === 'slow') {",
      "    const c = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' })",
      `    writeFileSync(${JSON.stringify(pidFile)}, String(c.pid))`,
      '    await new Promise((r) => setTimeout(r, 120000))',
      '  }',
      '})',
      '',
    ].join('\n'),
  })
  let pid = null
  try {
    const r = run(
      repo,
      [
        row({
          test: 'src/slow.test.mjs',
          target: 'src/slow.mjs',
          find: "'fast'",
          replace: "'slow'",
        }),
      ],
      { env: { REPLAY_TIMEOUT_MS: '3000' } },
    )
    assert.equal(r.status, 0, r.out)
    assert.ok(existsSync(pidFile), `grandchild never started:\n${r.out}`)
    pid = Number(readFileSync(pidFile, 'utf8'))
    for (let i = 0; i < 30 && alive(pid); i++) await new Promise((res) => setTimeout(res, 100))
    assert.equal(alive(pid), false, `grandchild ${pid} survived the timeout`)
    assert.deepEqual(readdirSync(repo.scratch), [], 'scratch dir left entries behind')
  } finally {
    if (pid && alive(pid)) process.kill(pid, 'SIGKILL')
  }
})

// W5/B3: vitestVerdict(status, outFile, abs) grades only the testResults entry named abs.
const VDIR = '/scratch/wt/src'
const entry = (file, ...statuses) => ({
  name: path.join(VDIR, file),
  assertionResults: statuses.map((status) => ({ status })),
})
function verdictFile(name, obj) {
  const dir = mkdtempSync(path.join(tmpdir(), 'replay-verdict-'))
  made.push(dir)
  const f = path.join(dir, name)
  writeFileSync(f, typeof obj === 'string' ? obj : JSON.stringify(obj))
  return f
}
const report = (...entries) => ({ testResults: entries })

test('vitestVerdict maps status and the json report to green, red or broken', async () => {
  const { vitestVerdict } = await import(`${SCRIPT}?verdict`)
  const abs = path.join(VDIR, 'a.test.ts')
  const f = (name, obj) => verdictFile(name, obj)
  assert.equal(vitestVerdict(0, f('g.json', report(entry('a.test.ts', 'passed'))), abs), 'green')
  assert.equal(
    vitestVerdict(1, f('r.json', report(entry('a.test.ts', 'passed', 'failed'))), abs),
    'red',
  )
  assert.equal(vitestVerdict(1, f('b.json', report(entry('a.test.ts', 'passed'))), abs), 'broken')
  assert.equal(vitestVerdict(1, path.join(tmpdir(), 'no-such-report.json'), abs), 'broken')
  assert.equal(vitestVerdict(1, f('bad.json', 'not json'), abs), 'broken')
})

test('vitestVerdict counts failures only in the test file the row names', async () => {
  const { vitestVerdict } = await import(`${SCRIPT}?verdicttwo`)
  const f = verdictFile(
    'two.json',
    report(entry('page.test.ts', 'passed'), entry('page.test.tsx', 'failed')),
  )
  assert.equal(vitestVerdict(0, f, path.join(VDIR, 'page.test.ts')), 'green')
  assert.equal(vitestVerdict(1, f, path.join(VDIR, 'page.test.tsx')), 'red')
  assert.equal(vitestVerdict(1, f, path.join(VDIR, 'page.test.ts')), 'broken')
})

test('vitestVerdict is broken when no testResults entry names the test file exactly', async () => {
  const { vitestVerdict } = await import(`${SCRIPT}?verdictnomatch`)
  const f = verdictFile(
    'nomatch.json',
    report(entry('other.test.ts', 'failed'), {
      name: '/elsewhere/src/page.test.ts',
      assertionResults: [{ status: 'failed' }],
    }),
  )
  const abs = path.join(VDIR, 'page.test.ts')
  assert.equal(vitestVerdict(1, f, abs), 'broken')
  assert.equal(vitestVerdict(0, f, abs), 'broken')
  assert.equal(vitestVerdict(0, verdictFile('empty.json', report()), abs), 'broken')
})

test('a row whose find contains a triple backtick fence still parses', () => {
  const repo = makeRepo({
    'src/md.mjs': "export const md = '```x'\n",
    'src/md.test.mjs':
      "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { md } from './md.mjs'\ntest('md', () => assert.equal(md, '```x'))\n",
  })
  const r = run(repo, [
    row({ test: 'src/md.test.mjs', target: 'src/md.mjs', find: '```x', replace: 'y' }),
  ])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
})

test('vitestVerdict treats a status-0 report with zero tests as broken', async () => {
  const { vitestVerdict } = await import(`${SCRIPT}?verdict0`)
  const abs = path.join(VDIR, 'a.test.ts')
  assert.equal(vitestVerdict(0, verdictFile('z.json', report(entry('a.test.ts'))), abs), 'broken')
  assert.equal(
    vitestVerdict(0, verdictFile('n.json', report(entry('a.test.ts', 'passed'))), abs),
    'green',
  )
})

test('a replay sent SIGTERM mid-run leaves no live suite process and no replay worktree', async () => {
  const pidFile = path.join(tmpdir(), `replay-term-${process.pid}-${Date.now()}`)
  made.push(pidFile)
  const repo = makeRepo({
    'src/hang.mjs': "export const mode = 'fast'\n",
    'src/hang.test.mjs': [
      "import { writeFileSync } from 'node:fs'",
      "import { test } from 'node:test'",
      `writeFileSync(${JSON.stringify(pidFile)}, String(process.pid))`,
      "test('hang', async () => { await new Promise((r) => setTimeout(r, 120000)) })",
      '',
    ].join('\n'),
  })
  const capFile = path.join(repo.aux, 'capture.json')
  writeFileSync(
    capFile,
    JSON.stringify({
      toplevel: repo.root,
      agent_id: 'a1',
      ref: snapshot(repo),
      message: `x\n${fence([row({ test: 'src/hang.test.mjs', target: 'src/hang.mjs', find: "'fast'", replace: "'slow'" })])}\n`,
    }),
  )
  const child = spawn('node', [SCRIPT, '--from-capture', capFile], {
    cwd: repo.root,
    env: { ...process.env, TMPDIR: repo.scratch },
    stdio: 'ignore',
  })
  const exited = new Promise((res) => child.on('close', (code, sig) => res({ code, sig })))
  let pid = null
  try {
    for (let i = 0; i < 100 && !existsSync(pidFile); i++)
      await new Promise((r) => setTimeout(r, 100))
    assert.ok(existsSync(pidFile), 'suite never started')
    pid = Number(readFileSync(pidFile, 'utf8'))
    child.kill('SIGTERM')
    const { code } = await exited
    assert.equal(code, 143)
    for (let i = 0; i < 30 && alive(pid); i++) await new Promise((r) => setTimeout(r, 100))
    assert.equal(alive(pid), false, `suite process ${pid} survived SIGTERM`)
    assert.equal(git(repo.root, 'worktree', 'list').trim().split('\n').length, 1)
    assert.deepEqual(readdirSync(repo.scratch), [], 'scratch dir left entries behind')
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL')
    if (pid && alive(pid)) process.kill(pid, 'SIGKILL')
  }
})

// N5 (M1): fences anchor to line starts.
test('prose mentioning a json fence inline before a valid block still parses the rows', () => {
  const repo = makeRepo()
  const r = run(repo, null, {
    raw: `I used a \`\`\`json fence below.\n\n${fence([row()])}`,
  })
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
})

test('a report with CRLF line endings parses its json block', () => {
  const repo = makeRepo()
  const r = run(repo, null, { raw: fence([row()]).replace(/\n/g, '\r\n') })
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
})

// N6 (M4): an unreadable report is broken at any status.
test('vitestVerdict treats an unreadable report as broken even at status 0', async () => {
  const { vitestVerdict } = await import(`${SCRIPT}?verdictunreadable`)
  const abs = path.join(VDIR, 'a.test.ts')
  assert.equal(vitestVerdict(0, path.join(tmpdir(), 'no-such-report.json'), abs), 'broken')
  assert.equal(vitestVerdict(0, verdictFile('bad.json', 'not json'), abs), 'broken')
})

// R1: an uncaught error exits 3 with a crash warning.
// GROUP: replay-crash-wrapper-dropped
test('a scratch-creation failure exits 3 with WARNING: replay crashed', () => {
  const repo = makeRepo()
  const r = run(repo, [row()], { env: { TMPDIR: path.join(repo.aux, 'no', 'such', 'dir') } })
  assert.equal(r.status, 3, r.out)
  assert.match(r.out, /^WARNING: replay crashed \(.+\) — ungraded$/m, r.out)
})

// R4: a :line[:col] suffix on the target is stripped before the checks.
// GROUP: replay-target-line-suffix-kept
test('a target in file:line form grades as the bare file', () => {
  const repo = makeRepo()
  const r = run(repo, [row({ target: 'src/add.mjs:12' })])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
})

// GROUP: replay-target-line-suffix-kept
test('a test-file target in file:line form is a FAULT with exit 2', () => {
  const repo = makeRepo()
  const r = run(repo, [row({ target: 'src/add.test.mjs:3', find: 'adds', replace: 'adds x' })])
  assert.equal(r.status, 2, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 1, r.out)
  assert.equal(lines(r.out, 'OK').length, 0, r.out)
})

// B1: rows past the cap are cut before any FAULT check.
test('a row past the cap with find equal to replace is not a FAULT and counts as over the cap', () => {
  const repo = makeRepo()
  const rows = Array.from({ length: 18 }, () => row())
  rows[16] = row({ replace: 'a + b' })
  const r = run(repo, rows)
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 15, r.out)
  assert.match(r.out, /^WARNING: 3 rows over the cap of 15 ungraded/m, r.out)
  assert.match(r.out, /^SUMMARY .*graded=15 ungraded=3/m, r.out)
})

test('rows over the cap are counted ungraded when the first 15 are all malformed', () => {
  const repo = makeRepo()
  const rows = [...Array.from({ length: 15 }, () => row({ claim: 'unrun' })), row(), row()]
  const r = run(repo, rows)
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 0, r.out)
  assert.match(r.out, /^WARNING: 2 rows over the cap of 15 ungraded/m, r.out)
  assert.match(r.out, /^SUMMARY .*graded=0 ungraded=17/m, r.out)
})

// B2: the crash warning goes to stderr.
test('the replay crashed warning is written to stderr, not stdout', () => {
  const repo = makeRepo()
  const f = path.join(repo.aux, 'capture-b2.json')
  writeFileSync(
    f,
    JSON.stringify({
      toplevel: repo.root,
      agent_id: 'a1',
      ref: snapshot(repo),
      message: `x\n\n${fence([row()])}\n`,
    }),
  )
  const r = spawnSync('node', [SCRIPT, '--from-capture', f], {
    cwd: repo.root,
    encoding: 'utf8',
    env: { ...process.env, TMPDIR: path.join(repo.aux, 'no', 'such', 'dir') },
    timeout: 240_000,
  })
  assert.equal(r.status, 3, `${r.stdout}\n${r.stderr}`)
  assert.match(r.stderr, /^WARNING: replay crashed \(.+\) — ungraded$/m, r.stderr)
  assert.doesNotMatch(r.stdout, /replay crashed/, r.stdout)
})

// H3: a capture that cannot be read is a crash warning on stderr and exit 3, not a FAULT.
test('a missing capture path exits 3 with WARNING: replay crashed on stderr', () => {
  const repo = makeRepo()
  const r = spawnSync(
    'node',
    [SCRIPT, '--from-capture', path.join(repo.aux, 'no-such-capture.json')],
    {
      cwd: repo.root,
      encoding: 'utf8',
      env: { ...process.env, TMPDIR: repo.scratch },
      timeout: 240_000,
    },
  )
  assert.equal(r.status, 3, `${r.stdout}\n${r.stderr}`)
  assert.match(r.stderr, /^WARNING: replay crashed \(.+\) — ungraded$/m, r.stderr)
  assert.doesNotMatch(r.stdout, /FAULT/, r.stdout)
})

test('a capture holding invalid json is a FAULT with exit 2 and a SUMMARY', () => {
  const repo = makeRepo()
  const f = path.join(repo.aux, 'bad-capture.json')
  writeFileSync(f, '{not json')
  const r = spawnSync('node', [SCRIPT, '--from-capture', f], {
    cwd: repo.root,
    encoding: 'utf8',
    env: { ...process.env, TMPDIR: repo.scratch },
    timeout: 240_000,
  })
  assert.equal(r.status, 2, `${r.stdout}\n${r.stderr}`)
  assert.match(r.stdout, /^FAULT /m, r.stdout)
  assert.match(r.stdout, /^SUMMARY ok=0 mismatch=0 fault=1\b/m, r.stdout)
})

// L1: a linked worktree without node_modules links the main checkout's directories into the scratch.
test('a linked worktree without node_modules gets scratch links pointing at the main checkout', () => {
  const main = makeRepo({
    '.gitignore': 'node_modules\n',
    'apps/web/package.json': '{"name":"@t/web"}\n',
    'packages/a/package.json': '{"name":"@t/a"}\n',
  })
  for (const d of ['.', 'apps/web', 'packages/a']) write(main.root, `${d}/node_modules/marker`, 'm')
  const mainReal = realpathSync(main.root)
  const checks = ['.', 'apps/web', 'packages/a']
    .map(
      (d) =>
        `  assert.equal(realpathSync(path.join(here, '${d}', 'node_modules')), path.join(${JSON.stringify(mainReal)}, '${d}', 'node_modules'), '${d}')`,
    )
    .join('\n')
  write(
    main.root,
    'src/nm.test.mjs',
    `import assert from 'node:assert/strict'\nimport { realpathSync } from 'node:fs'\nimport path from 'node:path'\nimport { test } from 'node:test'\nimport { fileURLToPath } from 'node:url'\nimport { add } from './add.mjs'\ntest('links', () => {\n  const here = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')\n  assert.equal(add(2, 3), 5)\n${checks}\n})\n`,
  )
  git(main.root, 'add', '-A')
  git(main.root, 'commit', '-q', '-m', 'nm')
  const holder = mkdtempSync(path.join(tmpdir(), 'replay-linked-'))
  made.push(holder)
  const linked = path.join(holder, 'wt')
  git(main.root, 'worktree', 'add', '-q', '--detach', linked, 'HEAD')
  git(linked, 'config', 'user.email', 't@t')
  git(linked, 'config', 'user.name', 't')
  git(linked, 'update-ref', 'refs/remotes/origin/master', 'HEAD')
  assert.equal(existsSync(path.join(linked, 'node_modules')), false)
  const repo = { root: linked, scratch: main.scratch, aux: main.aux }
  const r = run(repo, [row({ test: 'src/nm.test.mjs' })])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
})

// GROUP: replay-control-char-row-accepted
for (const field of ['test', 'target']) {
  test(`a ${field} containing a control character is malformed, one warning line, no forged SUMMARY`, () => {
    const repo = makeRepo()
    const bad = 'x\nSUMMARY ok=0 mismatch=0 fault=0\ny.test.mjs'
    const r = run(repo, [row({ [field]: bad })])
    assert.equal(r.status, 0, r.out)
    const w = lines(r.out, 'WARNING: row 1 malformed')
    assert.equal(w.length, 1, r.out)
    assert.match(w[0], new RegExp(`\\(field "${field}" contains a control character\\)`), r.out)
    assert.equal(
      lines(r.out, 'SUMMARY').filter((l) => !/graded=/.test(l)).length,
      0,
      `forged SUMMARY line: ${r.out}`,
    )
  })
}

// GROUP: replay-symlink-target-graded
test('a tracked symlink target resolving outside the snapshot is ungraded and its destination unchanged', () => {
  const repo = makeRepo()
  const outside = path.join(repo.aux, 'outside.mjs')
  writeFileSync(outside, ADD)
  made.push(path.dirname(outside))
  symlinkSync(outside, path.join(repo.root, 'src/link.mjs'))
  write(repo.root, 'src/link.test.mjs', ADD_TEST.replace('./add.mjs', './link.mjs'))
  const r = run(repo, [row({ test: 'src/link.test.mjs', target: 'src/link.mjs' })])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length + lines(r.out, 'MISMATCH').length, 0, r.out)
  assert.match(r.out, /target resolves outside the scratch tree/, r.out)
  assert.match(r.out, /^SUMMARY .*graded=0 ungraded=1/m, r.out)
  assert.equal(readFileSync(outside, 'utf8'), ADD)
})
