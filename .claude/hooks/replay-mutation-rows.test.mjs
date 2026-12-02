// Tests for replay-mutation-rows.mjs. Run: node --test .claude/hooks/replay-mutation-rows.test.mjs
// Each case builds a throwaway git repo with a node:test suite, runs the grader with cwd = that
// repo and TMPDIR = an owned dir (so scratch worktree cleanup is observable).
// Vitest dispatch is covered by live acceptance (no vitest in a temp repo).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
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
  made.push(root, scratch)
  git(root, 'init', '-q')
  git(root, 'config', 'user.email', 't@t')
  git(root, 'config', 'user.name', 't')
  const all = { 'src/add.mjs': ADD, 'src/add.test.mjs': ADD_TEST, ...files }
  for (const [rel, text] of Object.entries(all)) write(root, rel, text)
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'init')
  git(root, 'update-ref', 'refs/remotes/origin/master', 'HEAD')
  return { root, scratch }
}

const row = (o = {}) => ({
  test: 'src/add.test.mjs',
  target: 'src/add.mjs',
  find: 'a + b',
  replace: 'a - b',
  claim: 'red',
  ...o,
})

function report(root, rows, raw) {
  const body = raw ?? `\`\`\`json\n${JSON.stringify(rows)}\n\`\`\``
  const f = path.join(root, '..', `report-${path.basename(root)}.md`)
  writeFileSync(f, `Findings.\n\nMUTATIONS: table\n\n${body}\n`)
  made.push(f)
  return f
}

function run(repo, rows, { raw, env = {}, script = SCRIPT } = {}) {
  const f = report(repo.root, rows, raw)
  const r = spawnSync('node', [script, '--from-report', f], {
    cwd: repo.root,
    encoding: 'utf8',
    env: { ...process.env, TMPDIR: repo.scratch, ...env },
    timeout: 240_000,
  })
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` }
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

test('claimed green that goes red is a MISMATCH with exit 1', () => {
  const repo = makeRepo()
  const r = run(repo, [row({ claim: 'green' })])
  assert.equal(r.status, 1, r.out)
  assert.equal(lines(r.out, 'MISMATCH').length, 1, r.out)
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

test('a suite red at baseline is a FAULT for its rows', () => {
  const repo = makeRepo({ 'src/add.mjs': 'export function add(a, b) {\n  return a * b + 1\n}\n' })
  const r = run(repo, [row({ find: 'a * b + 1', replace: 'a + b' })])
  assert.equal(r.status, 2, r.out)
  assert.match(lines(r.out, 'FAULT')[0] ?? '', /baseline/i, r.out)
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

test('an integration test row is a FAULT (not replayable)', () => {
  const repo = makeRepo({ 'src/db.integration.test.ts': '// integration\n' })
  const r = run(repo, [row({ test: 'src/db.integration.test.ts' })])
  assert.equal(r.status, 2, r.out)
  assert.match(lines(r.out, 'FAULT')[0] ?? '', /not replayable/i, r.out)
})

test('a target and test in different workspace packages is a FAULT', () => {
  const repo = makeRepo({
    'packages/a/package.json': '{"name":"@t/a"}\n',
    'packages/b/package.json': '{"name":"@t/b"}\n',
    'packages/a/x.test.mjs': ADD_TEST.replace('./add.mjs', '../b/add.mjs'),
    'packages/b/add.mjs': ADD,
  })
  const r = run(repo, [row({ test: 'packages/a/x.test.mjs', target: 'packages/b/add.mjs' })])
  assert.equal(r.status, 2, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 1, r.out)
})

for (const [name, raw, message] of [
  ['malformed json', '```json\n[{"test":\n```', /malformed/],
  ['no json block', 'MUTATIONS: none', /no fenced json block/],
  [
    'a missing field',
    `\`\`\`json\n${JSON.stringify([{ test: 'src/add.test.mjs', target: 'src/add.mjs', find: 'a + b', claim: 'red' }])}\n\`\`\``,
    /field "replace"/,
  ],
  [
    'a bad claim',
    `\`\`\`json\n${JSON.stringify([row({ claim: 'unrun' })])}\n\`\`\``,
    /claim must be/,
  ],
]) {
  test(`${name} in the report is a FAULT with exit 2`, () => {
    const repo = makeRepo()
    const r = run(repo, null, { raw })
    assert.equal(r.status, 2, r.out)
    assert.ok(lines(r.out, 'FAULT').length >= 1, r.out)
    assert.match(lines(r.out, 'FAULT')[0] ?? '', message, r.out)
  })
}

test('an untracked test file in the main checkout is replayed', () => {
  const repo = makeRepo()
  write(repo.root, 'src/new.test.mjs', ADD_TEST.replace("'adds'", "'adds new'"))
  const r = run(repo, [row({ test: 'src/new.test.mjs' })])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
})

test('a timed-out run is a FAULT, never a MISMATCH', () => {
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
  assert.equal(r.status, 2, r.out)
  assert.equal(lines(r.out, 'MISMATCH').length, 0, r.out)
  assert.equal(lines(r.out, 'FAULT').length, 1, r.out)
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
  const idx = path.join(repo.scratch, 'snap-index')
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

const tableLine = (test, verdict) => `${test} | desc | ${verdict} |`

function capReport(rows, table = []) {
  return `Findings.\n\nMUTATIONS: table\n\n${table.join('\n')}\n\n\`\`\`json\n${JSON.stringify(rows)}\n\`\`\`\n`
}

function runCapture(repo, capture) {
  const f = path.join(repo.scratch, 'capture.json')
  writeFileSync(f, JSON.stringify({ toplevel: repo.root, agent_id: 'a1', ...capture }))
  const r = spawnSync('node', [SCRIPT, '--from-capture', f], {
    cwd: repo.root,
    encoding: 'utf8',
    env: { ...process.env, TMPDIR: repo.scratch },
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
    message: capReport([row({ test: 'src/new.test.mjs' })], [tableLine('src/new.test.mjs', 'red')]),
  })
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
})

test('--from-capture with an error is a FAULT naming the capture', () => {
  const repo = makeRepo()
  const r = runCapture(repo, { error: 'no report found' })
  assert.equal(r.status, 2, r.out)
  assert.match(lines(r.out, 'FAULT')[0] ?? '', /capture failed/, r.out)
})

test('--from-capture: a changed unit test without a row is a FAULT', () => {
  const repo = makeRepo()
  write(repo.root, 'src/new.test.mjs', NEW_TEST)
  write(repo.root, 'src/other.test.mjs', NEW_TEST.replace("'adds new'", "'adds other'"))
  const ref = snapshot(repo)
  const r = runCapture(repo, {
    ref,
    message: capReport([row({ test: 'src/new.test.mjs' })], [tableLine('src/new.test.mjs', 'red')]),
  })
  assert.equal(r.status, 2, r.out)
  assert.match(lines(r.out, 'FAULT').join('\n'), /src\/other\.test\.mjs/, r.out)
})

test('--from-capture: an unrun row on a unit test is a FAULT', () => {
  const repo = makeRepo()
  write(repo.root, 'src/new.test.mjs', NEW_TEST)
  const ref = snapshot(repo)
  const r = runCapture(repo, {
    ref,
    message: capReport(
      [row({ test: 'src/new.test.mjs' })],
      [tableLine('src/new.test.mjs', 'unrun')],
    ),
  })
  assert.equal(r.status, 2, r.out)
  assert.match(lines(r.out, 'FAULT').join('\n'), /unrun/, r.out)
})

test('--from-capture: none in scope with no changed tests exits 0', () => {
  const repo = makeRepo()
  write(repo.root, 'docs/note.md', 'x\n')
  const ref = snapshot(repo)
  const r = runCapture(repo, { ref, message: 'Done.\n\nMUTATIONS: none in scope\n' })
  assert.equal(r.status, 0, r.out)
})

test('--from-capture: none in scope with a changed test is a FAULT', () => {
  const repo = makeRepo()
  write(repo.root, 'src/new.test.mjs', NEW_TEST)
  const ref = snapshot(repo)
  const r = runCapture(repo, { ref, message: 'Done.\n\nMUTATIONS: none in scope\n' })
  assert.equal(r.status, 2, r.out)
  assert.match(lines(r.out, 'FAULT').join('\n'), /src\/new\.test\.mjs/, r.out)
})

test('--from-capture: none in scope with only an integration test changed exits 0', () => {
  const repo = makeRepo()
  write(repo.root, 'src/db.integration.test.ts', '// integration\n')
  const ref = snapshot(repo)
  const r = runCapture(repo, { ref, message: 'Done.\n\nMUTATIONS: none in scope\n' })
  assert.equal(r.status, 0, r.out)
})

test('--from-capture: a test changed in an earlier branch commit needs a row', () => {
  const repo = makeRepo()
  write(repo.root, 'src/early.test.mjs', NEW_TEST.replace("'adds new'", "'adds early'"))
  git(repo.root, 'add', '-A')
  git(repo.root, 'commit', '-q', '-m', 'earlier branch commit')
  write(repo.root, 'src/new.test.mjs', NEW_TEST)
  const ref = snapshot(repo)
  const r = runCapture(repo, {
    ref,
    message: capReport([row({ test: 'src/new.test.mjs' })], [tableLine('src/new.test.mjs', 'red')]),
  })
  assert.equal(r.status, 2, r.out)
  assert.match(lines(r.out, 'FAULT').join('\n'), /src\/early\.test\.mjs/, r.out)
})

test('--from-capture: an unresolvable origin/master is a FAULT', () => {
  const repo = makeRepo()
  write(repo.root, 'src/new.test.mjs', NEW_TEST)
  const ref = snapshot(repo)
  git(repo.root, 'update-ref', '-d', 'refs/remotes/origin/master')
  const r = runCapture(repo, {
    ref,
    message: capReport([row({ test: 'src/new.test.mjs' })], [tableLine('src/new.test.mjs', 'red')]),
  })
  assert.equal(r.status, 2, r.out)
  assert.match(lines(r.out, 'FAULT').join('\n'), /origin\/master/, r.out)
})

test('--from-capture: a deleted test file needs no row', () => {
  const repo = makeRepo()
  write(repo.root, 'src/new.test.mjs', NEW_TEST)
  rmSync(path.join(repo.root, 'src/add.test.mjs'))
  const ref = snapshot(repo)
  const r = runCapture(repo, {
    ref,
    message: capReport([row({ test: 'src/new.test.mjs' })], [tableLine('src/new.test.mjs', 'red')]),
  })
  assert.equal(r.status, 0, r.out)
})

test('--from-capture: a test with a non-ASCII name needs and takes a row', () => {
  const repo = makeRepo()
  const name = 'src/\u00fcn\u00ef.test.mjs'
  write(repo.root, name, NEW_TEST)
  const ref = snapshot(repo)
  const r = runCapture(repo, {
    ref,
    message: capReport([row({ test: name })], [tableLine(name, 'red')]),
  })
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
})

test('--from-capture: a test in a spaced nested directory is replayed', () => {
  const repo = makeRepo()
  const name = 'packages/a/sub dir/spaced add.test.mjs'
  write(repo.root, 'packages/a/package.json', '{"name":"@t/a"}\n')
  write(repo.root, 'packages/a/sub dir/add.mjs', ADD)
  write(repo.root, name, NEW_TEST)
  const ref = snapshot(repo)
  const r = runCapture(repo, {
    ref,
    message: capReport(
      [row({ test: name, target: 'packages/a/sub dir/add.mjs' })],
      [tableLine(name, 'red')],
    ),
  })
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
})

for (const [name, cell] of [
  ['a leading pipe', '| src/new.test.mjs | desc | unrun |'],
  ['backticks and a line number', '`src/new.test.mjs:12` | desc | unrun |'],
  ['a pipe inside the mutation cell', 'src/new.test.mjs | a \\| b | unrun |'],
]) {
  test(`--from-capture: a table row with ${name} is parsed`, () => {
    const repo = makeRepo()
    write(repo.root, 'src/new.test.mjs', NEW_TEST)
    const ref = snapshot(repo)
    const r = runCapture(repo, {
      ref,
      message: capReport([row({ test: 'src/new.test.mjs' })], [cell]),
    })
    assert.equal(r.status, 2, r.out)
    assert.match(lines(r.out, 'FAULT').join('\n'), /unrun/, r.out)
  })
}

test('a mutation that breaks the module load is a FAULT, never red', () => {
  const repo = makeRepo()
  const r = run(repo, [row({ replace: ')))' })])
  assert.equal(r.status, 2, r.out)
  assert.equal(lines(r.out, 'OK').length, 0, r.out)
  assert.match(lines(r.out, 'FAULT')[0] ?? '', /broke the module/, r.out)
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

// Round 2 fixup (#1903): table parsing, row-required rule, budget, sweep, report checks.
const NONE = 'Done.\n\nMUTATIONS: none in scope\n'
const MULTI =
  "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { add } from './add.mjs'\ntest('multi', () => {\n  assert.equal(add(1, 1), 2)\n  expect(add(1, 1)\n  ).toBe(2)\n})\n"

for (const [name, cell] of [
  ['a trailing why cell', 'src/new.test.mjs:12 | flip | unrun | no time |'],
  ['no outer pipes', 'src/new.test.mjs:12 | flip | unrun | no time'],
  ['three columns', 'src/new.test.mjs | desc | unrun |'],
  ['a raw pipe inside the mutation cell', 'src/new.test.mjs | a | b | unrun |'],
]) {
  test(`--from-capture: a table row with ${name} is seen as unrun`, () => {
    const repo = makeRepo()
    write(repo.root, 'src/new.test.mjs', NEW_TEST)
    const ref = snapshot(repo)
    const r = runCapture(repo, {
      ref,
      message: capReport([row({ test: 'src/new.test.mjs' })], [cell]),
    })
    assert.equal(r.status, 2, r.out)
    assert.match(lines(r.out, 'FAULT').join('\n'), /unrun/, r.out)
  })
}

test('--from-capture: a changed .test.sh needs no row', () => {
  const repo = makeRepo()
  write(repo.root, 'src/x.test.sh', '#!/bin/sh\ntest 1\n')
  const ref = snapshot(repo)
  const r = runCapture(repo, { ref, message: NONE })
  assert.equal(r.status, 0, r.out)
})

test('--from-capture: a changed root-package .test.ts needs no row', () => {
  const repo = makeRepo()
  write(repo.root, 'src/x.test.ts', "test('x', () => { expect(1).toBe(1) })\n")
  const ref = snapshot(repo)
  const r = runCapture(repo, { ref, message: NONE })
  assert.equal(r.status, 0, r.out)
})

test('--from-capture: an import-only change to a test needs no row', () => {
  const repo = makeRepo({ 'src/multi.test.mjs': MULTI })
  write(repo.root, 'src/multi.test.mjs', `import path from 'node:path'\n${MULTI}`)
  const ref = snapshot(repo)
  const r = runCapture(repo, { ref, message: NONE })
  assert.equal(r.status, 0, r.out)
})

for (const [name, edit] of [
  ['an added test(', (t) => `${t}test('another', () => {})\n`],
  [
    'a changed assert line',
    (t) => t.replace('assert.equal(add(1, 1), 2)', 'assert.equal(add(1, 1), 3)'),
  ],
  ['a changed ).toBe( continuation line', (t) => t.replace(').toBe(2)', ').toBe(3)')],
]) {
  test(`--from-capture: ${name} in an existing test needs a row`, () => {
    const repo = makeRepo({ 'src/multi.test.mjs': MULTI })
    write(repo.root, 'src/multi.test.mjs', edit(MULTI))
    const ref = snapshot(repo)
    const r = runCapture(repo, { ref, message: NONE })
    assert.equal(r.status, 2, r.out)
    assert.match(lines(r.out, 'FAULT').join('\n'), /src\/multi\.test\.mjs/, r.out)
  })
}

test('a json test in file:line form is replayed', () => {
  const repo = makeRepo()
  const r = run(repo, [row({ test: 'src/add.test.mjs:4' })])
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

test('an exhausted budget is a FAULT, exits 2 and leaves no worktree', () => {
  const repo = makeRepo()
  const r = run(repo, [row(), row({ replace: 'a * b' })], { env: { REPLAY_BUDGET_MS: '1' } })
  assert.equal(r.status, 2, r.out)
  assert.match(lines(r.out, 'FAULT').join('\n'), /replay budget exceeded after \d+ rows/, r.out)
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

test('--from-report: a changed unit test without a row is a FAULT', () => {
  const repo = makeRepo()
  write(repo.root, 'src/other.test.mjs', NEW_TEST.replace("'adds new'", "'adds other'"))
  const body = `${tableLine('src/add.test.mjs', 'red')}\n\n\`\`\`json\n${JSON.stringify([row()])}\n\`\`\``
  const r = run(repo, null, { raw: body })
  assert.equal(r.status, 2, r.out)
  assert.match(lines(r.out, 'FAULT').join('\n'), /src\/other\.test\.mjs/, r.out)
})

test('--from-report: a file deleted in the dirty tree is absent from the scratch tree', () => {
  const guard =
    "import assert from 'node:assert/strict'\nimport { existsSync } from 'node:fs'\nimport { test } from 'node:test'\nimport { add } from './add.mjs'\ntest('gone', () => {\n  assert.equal(existsSync(new URL('./stale.txt', import.meta.url)), false)\n  assert.equal(add(2, 3), 5)\n})\n"
  const repo = makeRepo({ 'src/stale.txt': 'x\n', 'src/del.test.mjs': guard })
  rmSync(path.join(repo.root, 'src/stale.txt'))
  const r = run(repo, [row({ test: 'src/del.test.mjs' })])
  assert.equal(r.status, 0, r.out)
  assert.equal(lines(r.out, 'OK').length, 1, r.out)
})
