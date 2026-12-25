// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
// Run: node --test .claude/hooks/check-test-cleanup-guards.repo.test.mjs
// Baseline ratchet, CLI exit codes, whole-tree mode and pipeline wiring.
import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { INT, run, withMergeBase, withRepo } from './check-test-cleanup-guards.testkit.mjs'

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..')
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')
const B1_SRC = `afterAll(async () => {\n  await a.from('t').delete().eq('id', 1)\n})\n`
const B2_SRC = `test('x', async () => {\n  const { data } = await sb.rpc('f')\n  use(data as Row[])\n})\n`
const BASELINE = '.claude/test-guard-baseline.json'
const rows = (dir) =>
  Object.keys(JSON.parse(readFileSync(join(dir, BASELINE), 'utf8'))).filter((k) => k !== '_')

/** Repo with a B1 finding, tracked so --all sees it, baselined. */
function baselined(fn) {
  return withRepo((repo) => {
    repo.write(INT, B1_SRC)
    repo.git('add', '-A')
    const u = run(repo, ['--update-baseline'])
    assert.equal(u.status, 0, u.stderr)
    repo.git('add', BASELINE)
    return fn(repo)
  })
}

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes
test('a B1 finding absent from the baseline fails --all', () => {
  withRepo((repo) => {
    repo.write(INT, B1_SRC)
    repo.git('add', '-A')
    const r = run(repo, ['--all'])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /B1 /)
  })
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks
test('a baselined B1 finding passes --all and --staged', () => {
  baselined((repo) => {
    assert.equal(run(repo, ['--all']).status, 0)
    assert.equal(run(repo, ['--staged', INT]).status, 0)
  })
})

test('B1 baseline keys are B1:<path>@<sha16 of the trimmed line>#<index>', () => {
  baselined(({ dir }) => {
    const keys = rows(dir)
    assert.equal(keys.length, 1)
    assert.match(keys[0], new RegExp(`^B1:${INT.replace(/[./]/g, '\\$&')}@[0-9a-f]{16}#0$`))
  })
})

test('a baseline row survives a change of line number', () => {
  baselined((repo) => {
    repo.write(INT, `// moved\n\n${B1_SRC}`)
    assert.equal(run(repo, ['--all']).status, 0)
  })
})

// GROUP: check-test-cleanup-guards-always-passes
test('a stale baseline row fails --all', () => {
  baselined((repo) => {
    repo.write(
      INT,
      `afterAll(async () => {\n  await a.from('t').delete().eq('id', 1).select('id')\n})\n`,
    )
    const r = run(repo, ['--all'])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /stale/i)
  })
})

test('staged mode skips the stale-row check', () => {
  baselined((repo) => {
    repo.write('apps/web/e2e/other.spec.ts', `test('x', () => {})\n`)
    assert.equal(run(repo, ['--staged', 'apps/web/e2e/other.spec.ts']).status, 0)
  })
})

test('a second identical B1 line is a new finding, keyed by occurrence index', () => {
  baselined((repo) => {
    repo.write(INT, `${B1_SRC}${B1_SRC}`)
    repo.git('add', INT)
    assert.equal(run(repo, ['--staged', INT]).status, 1)
  })
})

test('enforcement never writes the baseline', () => {
  baselined((repo) => {
    const before = readFileSync(join(repo.dir, BASELINE), 'utf8')
    repo.write(INT, `${B1_SRC}${B1_SRC}`)
    repo.git('add', INT)
    run(repo, ['--staged', INT])
    run(repo, ['--all'])
    assert.equal(readFileSync(join(repo.dir, BASELINE), 'utf8'), before)
  })
})

test('B2 findings are never baselined: --update-baseline writes no B2 row and the run still fails', () => {
  withRepo((repo) => {
    repo.write(INT, B2_SRC)
    repo.git('add', '-A')
    run(repo, ['--update-baseline'])
    if (existsSync(join(repo.dir, BASELINE)))
      assert.deepEqual(
        rows(repo.dir).filter((k) => k.startsWith('B2')),
        [],
      )
    const r = run(repo, ['--all'])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /B2 /)
  })
})

test('--update-baseline with nothing to record leaves no B1 rows', () => {
  withRepo((repo) => {
    repo.write(INT, `test('x', () => {})\n`)
    repo.git('add', '-A')
    assert.equal(run(repo, ['--update-baseline']).status, 0)
    if (existsSync(join(repo.dir, BASELINE))) assert.deepEqual(rows(repo.dir), [])
  })
})

test('--all scans only the integration and e2e scopes', () => {
  withRepo((repo) => {
    repo.write('apps/web/lib/x.ts', B1_SRC)
    repo.git('add', '-A')
    assert.equal(run(repo, ['--all']).status, 0)
  })
})

// ------------------------------------------------------ baseline growth vs merge-base

/** Repo whose merge-base holds one B1 row; the branch then holds two findings, both recorded. */
function grown(baseBody, fn) {
  return withRepo((repo) => {
    repo.write(INT, B1_SRC)
    repo.git('add', '-A')
    assert.equal(run(repo, ['--update-baseline']).status, 0)
    withMergeBase(repo, baseBody ?? readFileSync(join(repo.dir, BASELINE), 'utf8'))
    repo.write(INT, `${B1_SRC}${B1_SRC}`)
    repo.git('add', '-A')
    assert.equal(run(repo, ['--update-baseline']).status, 0)
    return fn(repo)
  })
}

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-baseline-growth-ignored
test('a baseline key absent from the merge-base baseline fails --all', () => {
  grown(null, (repo) => {
    const r = run(repo, ['--all'])
    assert.equal(r.status, 1, r.stderr)
    assert.match(r.stderr, /shrink-only/)
  })
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-baseline-growth-ignored
test('--all fails when the baseline gains a key absent at the merge-base', () => {
  grown('{"_":"empty"}\n', (repo) => {
    const r = run(repo, ['--all'])
    assert.equal(r.status, 1, r.stderr)
    assert.match(r.stderr, /grew by/)
  })
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks
test('a baseline with no file at the merge-base passes --all', () => {
  withRepo((repo) => {
    repo.write(INT, B1_SRC)
    withMergeBase(repo, null)
    assert.equal(run(repo, ['--update-baseline']).status, 0)
    repo.git('add', '-A')
    const r = run(repo, ['--all'])
    assert.equal(r.status, 0, r.stderr)
  })
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks
test('a baseline that only shrinks against the merge-base passes --all', () => {
  withRepo((repo) => {
    repo.write(INT, `${B1_SRC}${B1_SRC}`)
    repo.git('add', '-A')
    assert.equal(run(repo, ['--update-baseline']).status, 0)
    withMergeBase(repo, readFileSync(join(repo.dir, BASELINE), 'utf8'))
    repo.write(INT, B1_SRC)
    repo.git('add', '-A')
    assert.equal(run(repo, ['--update-baseline']).status, 0)
    const r = run(repo, ['--all'])
    assert.equal(r.status, 0, r.stderr)
  })
})

// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-ci-fail-closed-dropped, check-test-cleanup-guards-ci-fail-closed-dropped
test('--all exits 2 when CI is set and origin/master is missing', () => {
  baselined((repo) => {
    const r = run(repo, ['--all'], { CI: '1' })
    assert.equal(r.status, 2, r.stderr)
  })
})

test('exits 2 on an unknown flag', () => {
  withRepo((repo) => assert.equal(run(repo, ['--bogus']).status, 2))
})

test('exits 2 on an unreadable baseline', () => {
  baselined((repo) => {
    writeFileSync(join(repo.dir, BASELINE), '{not json')
    assert.equal(run(repo, ['--all']).status, 2)
  })
})

// ------------------------------------------------------ staged index reads

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-staged-baseline-from-worktree
test('--staged reads the baseline from the index, not the worktree', () => {
  withRepo((repo) => {
    repo.write(INT, B1_SRC)
    repo.git('add', '-A')
    assert.equal(run(repo, ['--update-baseline']).status, 0)
    const r = run(repo, ['--staged', INT])
    assert.equal(r.status, 1, r.stderr)
    assert.match(r.stderr, /B1 /)
  })
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks
test('--staged with no baseline in the index treats it as empty', () => {
  withRepo((repo) => {
    repo.write(INT, `test('x', () => {})\n`)
    repo.git('add', '-A')
    const r = run(repo, ['--staged', INT])
    assert.equal(r.status, 0, r.stderr)
  })
})

// CONTROL: red
// GROUP: check-test-cleanup-guards-always-passes, check-test-cleanup-guards-staged-reads-working-copy, check-test-cleanup-guards-staged-show-failure-skips
test('--staged exits 2 when git show fails for a path that is in the index', () => {
  withRepo((repo) => {
    repo.write(INT, B1_SRC)
    repo.git('add', INT)
    const sha = repo.git('rev-parse', `:${INT}`).trim()
    rmSync(join(repo.dir, '.git', 'objects', sha.slice(0, 2), sha.slice(2)), { force: true })
    const r = run(repo, ['--staged', INT])
    assert.equal(r.status, 2, r.stderr)
    assert.match(r.stderr, /cannot read/)
  })
})

// CONTROL: green
// GROUP: check-test-cleanup-guards-always-blocks, check-test-cleanup-guards-staged-reads-working-copy
test('--staged skips a path absent from the index', () => {
  withRepo((repo) => {
    repo.write(INT, B1_SRC)
    const r = run(repo, ['--staged', INT])
    assert.equal(r.status, 0, r.stderr)
  })
})

// GROUP: check-test-cleanup-guards-all-cwd-not-root, check-test-cleanup-guards-all-cwd-not-root
test('--all run from a subdirectory reports a B1 hit outside that subdirectory', () => {
  withRepo((repo) => {
    repo.write(INT, B1_SRC)
    repo.write('apps/web/keep.txt', 'x')
    repo.git('add', '-A')
    const r = run(repo, ['--all'], {}, join(repo.dir, 'apps', 'web'))
    assert.equal(r.status, 1, r.stderr)
    assert.match(r.stderr, /B1 /)
  })
})

// ---------------------------------------------------------------- wiring

test('lefthook runs test-cleanup-guards on staged ts files', () => {
  const yml = read('lefthook.yml')
  assert.match(yml, /test-cleanup-guards:/)
  assert.match(
    yml,
    /node \.claude\/hooks\/check-test-cleanup-guards\.mjs --staged \{staged_files\}/,
  )
})

test('pipeline.json lists test-cleanup-guards in pre-commit and registers the guard with both suites', () => {
  const p = JSON.parse(read('.claude/pipeline.json'))
  assert.ok(p.hooks['pre-commit'].includes('test-cleanup-guards'))
  const g = p.guards['.claude/hooks/check-test-cleanup-guards.mjs']
  assert.equal(g?.base, 'check-test-cleanup-guards')
  assert.deepEqual(g?.suites, [
    '.claude/hooks/check-test-cleanup-guards.test.mjs',
    '.claude/hooks/check-test-cleanup-guards.repo.test.mjs',
  ])
})

test('ci.yml runs the --all step and both suites', () => {
  const ci = read('.github/workflows/ci.yml')
  assert.match(ci, /node \.claude\/hooks\/check-test-cleanup-guards\.mjs --all/)
  assert.match(ci, /node --test \.claude\/hooks\/check-test-cleanup-guards\.test\.mjs/)
  assert.match(ci, /node --test \.claude\/hooks\/check-test-cleanup-guards\.repo\.test\.mjs/)
})

test('mutations file grades always-passes and always-blocks', () => {
  const m = JSON.parse(read('.claude/hooks/check-test-cleanup-guards.mutations.json'))
  const ids = m.mutations.map((x) => x.id)
  assert.ok(ids.includes('check-test-cleanup-guards-always-passes'))
  assert.ok(ids.includes('check-test-cleanup-guards-always-blocks'))
})

// GROUP: check-test-cleanup-guards-scope-integration-suffix-ignored, check-test-cleanup-guards-b1-select-detection-ignored, check-test-cleanup-guards-b1-finally-context-dropped, check-test-cleanup-guards-b1-cleanup-file-context-dropped
test('the live tree passes --all with the committed baseline', () => {
  const r = run({ dir: ROOT }, ['--all'])
  assert.equal(r.status, 0, r.stderr)
})
