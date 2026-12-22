// Run: node --test .claude/hooks/run-mutations.baseline.test.mjs
//
// Unmutated baseline per data file (#1827): a suite red with NO mutation applied is a FAULT, never
// CAUGHT; the scratch checkout resolves the root `node_modules`.
//
// Fixture repos are driven through the harness CLI (cwd = fixture repo), like the fault fixture in
// `run-mutations.spawn.test.mjs`. Suites emit raw TAP: a nested `node --test` inside this runner
// would see NODE_TEST_CONTEXT and emit no plan line.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { assertUsable, runNode } from './spawn.testkit.mjs'

const HARNESS = fileURLToPath(new URL('./run-mutations.mjs', import.meta.url))
const { NODE_TEST_CONTEXT: _ntc, ...env } = process.env
const dirs = []
process.once('exit', () => {
  for (const d of dirs) {
    try {
      rmSync(d, { recursive: true, force: true })
    } catch {
      /* best effort */
    }
  }
})

/**
 * Fixture repo: target.mjs, one suite (source given), one data file with `mutations`.
 * `extra(dir)` may add untracked files before the run.
 */
function buildRepo({ suiteSource, mutations, extra }) {
  const dir = mkdtempSync(join(tmpdir(), 'rm-baseline-'))
  dirs.push(dir)
  const genv = {
    ...process.env,
    GIT_AUTHOR_NAME: 'test',
    GIT_AUTHOR_EMAIL: 'test@test',
    GIT_COMMITTER_NAME: 'test',
    GIT_COMMITTER_EMAIL: 'test@test',
  }
  const g = (args) => {
    const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: genv })
    assertUsable(`git ${args.join(' ')}`, r)
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`)
  }
  writeFileSync(join(dir, 'target.mjs'), 'export const x = 1\n')
  writeFileSync(join(dir, 'suite.test.mjs'), suiteSource)
  g(['init', '-q', '.'])
  g(['add', 'target.mjs', 'suite.test.mjs'])
  g(['commit', '-q', '-m', 'init'])
  mkdirSync(join(dir, '.claude', 'hooks'), { recursive: true })
  writeFileSync(
    join(dir, '.claude', 'hooks', 'fixture.mutations.json'),
    JSON.stringify({ target: 'target.mjs', suites: ['suite.test.mjs'], mutations }),
  )
  extra?.(dir)
  return dir
}

const run = (label, dir) => runNode(label, [HARNESS], { cwd: dir, env })

const mut = (id, expectRed) => ({
  id,
  find: 'export const x = 1',
  replace: 'export const x = 2',
  expectRed,
})

// Suites are real node:test files: the harness runs them under `node --test` and reads its TAP.
const head =
  "import test from 'node:test'\nimport assert from 'node:assert/strict'\n" +
  "import { existsSync, readFileSync, appendFileSync } from 'node:fs'\n" +
  "const t = readFileSync('target.mjs', 'utf8')\n"
const readsTarget = "test('reads target', () => assert.ok(!t.includes('x = 2')))\n"
const suiteWithAlwaysRed = `${head}test('always red', () => assert.fail('x'))\n${readsTarget}`

// MUTATION: delete the `await baselineFor(data)` line in runMutation.
// The always-red test then lands in the failing set of the mutated run and the exact-set
// comparison reports CAUGHT for a test the mutation did not break.
// GROUP: baseline-await-dropped
test('a suite test red with NO mutation applied is a FAULT, not CAUGHT', () => {
  const dir = buildRepo({
    suiteSource: suiteWithAlwaysRed,
    mutations: [mut('breaks-target', ['always red', 'reads target'])],
  })
  const r = run('harness, red baseline', dir)
  assert.equal(r.status, 2, `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`)
  assert.ok(r.stdout.includes('1 could not be graded'), `stdout:\n${r.stdout}`)
  assert.doesNotMatch(r.stdout, /CAUGHT\s+breaks-target/)
})

// MUTATION: move the baselineFor call inside the per-mutation path without the WeakMap memo.
// Every mutation then pays its own baseline suite run.
test('baseline runs once per data file, not per mutation', () => {
  const cdir = mkdtempSync(join(tmpdir(), 'rm-counter-'))
  dirs.push(cdir)
  const counter = join(cdir, 'runs.log')
  writeFileSync(counter, '')
  const suiteSource = `${head}appendFileSync(${JSON.stringify(counter)}, 'x\\n')\n${readsTarget}`
  const repo = buildRepo({
    suiteSource,
    mutations: [mut('first', ['reads target']), mut('second', ['reads target'])],
  })
  const r = run('harness, two mutations', repo)
  assert.equal(r.status, 0, `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`)
  const runs = readFileSync(counter, 'utf8').split('\n').filter(Boolean).length
  assert.equal(runs, 3, 'two mutation runs plus exactly one baseline run')
})

// MUTATION: delete the symlinkSync of root node_modules in prepareMutation.
// The scratch checkout then lacks node_modules/marker, so the suite is red at baseline.
// Real-world instance: lefthook-install.mutations.json, whose suite needs the root install.
// GROUP: scratch-node-modules-symlink-dropped
test('scratch checkout resolves root node_modules', () => {
  const suiteSource = `${head}test('sees node_modules', () => assert.ok(existsSync('node_modules/marker')))\n${readsTarget}`
  const dir = buildRepo({
    suiteSource,
    mutations: [mut('breaks-target', ['reads target'])],
    extra: (d) => {
      mkdirSync(join(d, 'node_modules'))
      writeFileSync(join(d, 'node_modules', 'marker'), '')
    },
  })
  const r = run('harness, linked node_modules', dir)
  assert.equal(r.status, 0, `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`)
  assert.match(r.stdout, /CAUGHT\s+breaks-target/)
  assert.ok(existsSync(join(dir, 'node_modules', 'marker')), 'root node_modules left intact')
})

// MUTATION: make baselineFor throw unconditionally.
// A green baseline would then FAULT every mutation.
test('a green baseline still grades CAUGHT normally', () => {
  const suiteSource = `${head}${readsTarget}`
  const dir = buildRepo({ suiteSource, mutations: [mut('breaks-target', ['reads target'])] })
  const r = run('harness, green baseline', dir)
  assert.equal(r.status, 0, `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`)
  assert.match(r.stdout, /CAUGHT\s+breaks-target/)
  assert.ok(r.stdout.includes('0 could not be graded'), `stdout:\n${r.stdout}`)
})

test('a baseline run with no TAP plan names the baseline target', () => {
  const dir = buildRepo({
    suiteSource: `process.kill(process.ppid, 'SIGKILL')\nawait new Promise(() => {})\n`,
    mutations: [mut('breaks-target', ['reads target'])],
  })
  const r = run('harness, baseline without TAP', dir)
  assert.equal(r.status, 2, `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`)
  assert.match(`${r.stdout}${r.stderr}`, /baseline for target\.mjs/)
})

// MUTATION: drop the diagnostic lines from the baseline-red FAULT message in baselineFor.
// GROUP: baseline-diag-dropped, diag-capture-dropped, diag-block-skip-dropped
test('a red baseline FAULT prints the diagnostic of the red test', () => {
  const dir = buildRepo({
    suiteSource: `${head}test('always red', () => assert.fail('baseline-cause-marker'))\n${readsTarget}`,
    mutations: [mut('breaks-target', ['always red', 'reads target'])],
  })
  const r = run('harness, red baseline diagnostic', dir)
  assert.equal(r.status, 2, `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`)
  assert.match(`${r.stdout}${r.stderr}`, /baseline red: always red/)
  assert.match(`${r.stdout}${r.stderr}`, /baseline-cause-marker/)
})

// GROUP: dup-print, diag-capture-dropped, baseline-diag-dropped, diag-block-skip-dropped
test('a red baseline diagnostic prints once per data file, under the first mutation in input order', () => {
  const dir = buildRepo({
    suiteSource: `${head}test('always red', () => assert.fail('dup-cause-marker'))\n${readsTarget}`,
    mutations: [
      mut('first-mut', ['always red']),
      mut('second-mut', ['always red']),
      mut('third-mut', ['always red']),
    ],
  })
  const r = runNode('harness, red baseline, three mutations', [HARNESS, '--jobs', '3'], {
    cwd: dir,
    env,
  })
  assert.equal(r.status, 2, `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`)
  const out = `${r.stdout}${r.stderr}`
  const markerLines = out.split('\n').filter((l) => l.includes('dup-cause-marker'))
  assert.equal(markerLines.length, 1, `out:\n${out}`)
  assert.match(markerLines[0], /^ {4,}\S/)
  const at = (id) => out.search(new RegExp(`FAULT\\s+${id}`))
  assert.ok(at('first-mut') >= 0, out)
  assert.ok(at('second-mut') > at('first-mut'), out)
  assert.ok(at('third-mut') > at('second-mut'), out)
  const m = out.indexOf('dup-cause-marker')
  assert.ok(m > at('first-mut') && m < at('second-mut'), `diag not under first FAULT:\n${out}`)
  assert.equal((out.match(/baseline red: always red/g) ?? []).length, 3)
})
