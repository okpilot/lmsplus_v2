// Run: node --test .claude/hooks/check-weak-assertions.repo.test.mjs
// AC5, AC6, AC8: baseline ratchet, CLI exit codes, controls and pipeline wiring.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { BASELINE, GUARD, one, run, UNIT, withRepo } from './check-weak-assertions.testkit.mjs'
import { runNode } from './spawn.testkit.mjs'

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..')
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')
const WEAK = one(['expect(x).toBeDefined()'], 'loads the thing')
const rows = (dir) =>
  Object.keys(JSON.parse(readFileSync(join(dir, BASELINE), 'utf8'))).filter((k) => k !== '_')

function baselined(fn) {
  return withRepo((repo) => {
    repo.write(UNIT, WEAK)
    repo.git('add', '-A')
    const u = run(repo, ['--update-baseline'])
    assert.equal(u.status, 0, u.stderr)
    repo.git('add', BASELINE)
    return fn(repo)
  })
}

// CONTROL: red
// GROUP: check-weak-assertions-always-passes
test('a weak finding absent from the baseline fails --all', () => {
  withRepo((repo) => {
    repo.write(UNIT, WEAK)
    repo.git('add', '-A')
    const r = run(repo, ['--all'])
    assert.equal(r.status, 1, r.stderr)
    assert.match(r.stderr, /loads the thing/)
  })
})

// CONTROL: green
// GROUP: check-weak-assertions-always-blocks
test('a clean tree passes --all with no baseline rows', () => {
  withRepo((repo) => {
    repo.write(UNIT, one(['expect(x).toBe(1)']))
    repo.git('add', '-A')
    const u = run(repo, ['--update-baseline'])
    assert.equal(u.status, 0, u.stderr)
    repo.git('add', '-A')
    assert.equal(run(repo, ['--all']).status, 0)
  })
})

// GROUP: check-weak-assertions-always-blocks
test('a baselined finding passes --all and --staged', () => {
  baselined((repo) => {
    assert.equal(run(repo, ['--all']).status, 0)
    assert.equal(run(repo, ['--staged', UNIT]).status, 0)
  })
})

test('baseline keys are W1:<path>@<sha16 of the trimmed title>#<occurrence>', () => {
  baselined(({ dir }) => {
    const sha = createHash('sha256').update('loads the thing').digest('hex').slice(0, 16)
    assert.deepEqual(rows(dir), [`W1:${UNIT}@${sha}#0`])
  })
})

test('a second test with the same title is a new finding, keyed by occurrence', () => {
  baselined((repo) => {
    repo.write(UNIT, WEAK + WEAK)
    repo.git('add', UNIT)
    assert.equal(run(repo, ['--staged', UNIT]).status, 1)
    assert.equal(run(repo, ['--all']).status, 1)
  })
})

test('a baseline row survives a change of line number', () => {
  baselined((repo) => {
    repo.write(UNIT, `// moved\n\n${WEAK}`)
    assert.equal(run(repo, ['--all']).status, 0)
  })
})

// GROUP: check-weak-assertions-always-passes
test('a stale baseline row fails --all', () => {
  baselined((repo) => {
    repo.write(UNIT, one(['expect(x).toBe(1)'], 'loads the thing'))
    const r = run(repo, ['--all'])
    assert.equal(r.status, 1, r.stderr)
    assert.match(r.stderr, /stale/i)
  })
})

test('--staged skips the stale-row check', () => {
  baselined((repo) => {
    repo.write('apps/web/lib/other.test.ts', one(['expect(x).toBe(1)']))
    repo.git('add', 'apps/web/lib/other.test.ts')
    assert.equal(run(repo, ['--staged', 'apps/web/lib/other.test.ts']).status, 0)
  })
})

test('only --update-baseline writes the baseline file', () => {
  baselined((repo) => {
    const before = readFileSync(join(repo.dir, BASELINE), 'utf8')
    repo.write(UNIT, WEAK + WEAK)
    repo.git('add', UNIT)
    run(repo, ['--staged', UNIT])
    run(repo, ['--all'])
    assert.equal(readFileSync(join(repo.dir, BASELINE), 'utf8'), before)
    assert.equal(run(repo, ['--update-baseline']).status, 0)
    assert.equal(rows(repo.dir).length, 2)
  })
})

// ---------------------------------------------------------------- exit 2

// GROUP: check-weak-assertions-always-passes
test('exits 2 on an unknown flag', () => {
  withRepo((repo) => assert.equal(run(repo, ['--bogus']).status, 2))
})

test('exits 2 with no flag', () => {
  withRepo((repo) => assert.equal(run(repo, []).status, 2))
})

test('exits 2 on an unreadable or invalid baseline', () => {
  baselined((repo) => {
    writeFileSync(join(repo.dir, BASELINE), '{not json')
    assert.equal(run(repo, ['--all']).status, 2)
  })
})

test('exits 2 when typescript cannot be loaded', () => {
  const dir = mkdtempSync(join(tmpdir(), 'weak-assertions-nots-'))
  try {
    const copy = join(dir, 'check-weak-assertions.mjs')
    copyFileSync(GUARD, copy)
    withRepo((repo) => {
      repo.write(UNIT, WEAK)
      repo.git('add', '-A')
      const r = runNode('check-weak-assertions', [copy, '--all'], { cwd: repo.dir })
      assert.equal(r.status, 2, r.stderr)
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------- wiring

test('lefthook runs weak-assertions on staged ts files', () => {
  const yml = read('lefthook.yml')
  assert.match(yml, /weak-assertions:/)
  assert.match(yml, /node \.claude\/hooks\/check-weak-assertions\.mjs --staged \{staged_files\}/)
})

test('pipeline.json lists weak-assertions in pre-commit and registers the guard with both suites', () => {
  const p = JSON.parse(read('.claude/pipeline.json'))
  assert.ok(p.hooks['pre-commit'].includes('weak-assertions'))
  const g = p.guards['.claude/hooks/check-weak-assertions.mjs']
  assert.equal(g?.base, 'check-weak-assertions')
  assert.deepEqual(g?.suites, [
    '.claude/hooks/check-weak-assertions.test.mjs',
    '.claude/hooks/check-weak-assertions.repo.test.mjs',
  ])
})

test('ci.yml runs the --all step and both suites', () => {
  const ci = read('.github/workflows/ci.yml')
  assert.match(ci, /node \.claude\/hooks\/check-weak-assertions\.mjs --all/)
  assert.match(ci, /node --test \.claude\/hooks\/check-weak-assertions\.test\.mjs/)
  assert.match(ci, /node --test \.claude\/hooks\/check-weak-assertions\.repo\.test\.mjs/)
})

test('code-style.md test section points at the guard', () => {
  assert.match(read('.claude/rules/code-style.md'), /check-weak-assertions/)
})

test('mutations file grades always-passes, always-blocks and both mechanism mutations', () => {
  const m = JSON.parse(read('.claude/hooks/check-weak-assertions.mutations.json'))
  const ids = m.mutations.map((x) => x.id)
  for (const id of [
    'check-weak-assertions-always-passes',
    'check-weak-assertions-always-blocks',
    'check-weak-assertions-drop-not-handling',
    'check-weak-assertions-drop-noarg-check',
  ])
    assert.ok(ids.includes(id), id)
})

test('the committed baseline exists and the live tree passes --all', () => {
  assert.ok(existsSync(join(ROOT, BASELINE)))
  const r = run({ dir: ROOT }, ['--all'])
  assert.equal(r.status, 0, r.stderr)
})
