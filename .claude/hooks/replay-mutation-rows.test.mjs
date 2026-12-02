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

function run(repo, rows, { raw, env = {} } = {}) {
  const f = report(repo.root, rows, raw)
  const r = spawnSync('node', [SCRIPT, '--from-report', f], {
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
    row({ test: 'src/tag.test.mjs', target: 'src/tag.mjs', find: "'old'", replace: "'$&'" }),
  ])
  assert.equal(r.status, 0, r.out)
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

for (const [name, raw] of [
  ['malformed json', '```json\n[{"test":\n```'],
  ['no json block', 'MUTATIONS: none'],
  [
    'a missing field',
    `\`\`\`json\n${JSON.stringify([{ test: 'src/add.test.mjs', target: 'src/add.mjs', find: 'a + b', claim: 'red' }])}\n\`\`\``,
  ],
  ['a bad claim', `\`\`\`json\n${JSON.stringify([row({ claim: 'unrun' })])}\n\`\`\``],
]) {
  test(`${name} in the report is a FAULT with exit 2`, () => {
    const repo = makeRepo()
    const r = run(repo, null, { raw })
    assert.equal(r.status, 2, r.out)
    assert.ok(lines(r.out, 'FAULT').length >= 1, r.out)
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
