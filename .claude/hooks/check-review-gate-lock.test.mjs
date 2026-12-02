// Unit test for the pre-commit review-gate lock guard. Run:
//   node --test .claude/hooks/check-review-gate-lock.test.mjs
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { addWorktree, arm, cleanup, gitIn, makeRepo } from './review-gate.testkit.mjs'
import { runNode } from './spawn.testkit.mjs'

const GUARD = path.join(path.dirname(fileURLToPath(import.meta.url)), 'check-review-gate-lock.mjs')
/**
 * `process.env` minus `REVIEW_GATE_ROOT`. The writer half of the gate honours that var, so an
 * ambient value would silently steer every test below at the root they do not set.
 */
const CLEAN_ENV = { ...process.env }
delete CLEAN_ENV.REVIEW_GATE_ROOT

const run = (cwd) =>
  runNode('check-review-gate-lock.mjs', [GUARD], { cwd, timeout: 10_000, env: CLEAN_ENV })

// CONTROL: red
// GROUP: check-review-gate-lock-always-passes, check-review-gate-lock-empty-index-passes
test('exits 1 naming plan-critic when the review-gate lock exists', () => {
  const dir = makeRepo()
  try {
    arm(dir)
    const r = run(dir)
    assert.equal(r.status, 1)
    assert.match(`${r.stdout}${r.stderr}`, /plan-critic/)
  } finally {
    cleanup(dir)
  }
})

// CONTROL: green
// GROUP: check-review-gate-lock-always-blocks
test('exits 0 when no review-gate lock exists', () => {
  const dir = makeRepo()
  try {
    assert.equal(run(dir).status, 0)
  } finally {
    cleanup(dir)
  }
})

// GROUP: check-review-gate-lock-always-passes, check-review-gate-lock-no-common-dir, check-review-gate-lock-empty-index-passes
test('resolves the main checkout lock from a worktree', () => {
  const dir = makeRepo()
  try {
    const wt = addWorktree(dir, 'wt', 'wt-branch')
    arm(dir)
    const r = run(wt)
    assert.equal(r.status, 1)
    assert.match(`${r.stdout}${r.stderr}`, /plan-critic/)
  } finally {
    cleanup(dir)
  }
})

// GROUP: check-review-gate-lock-unresolvable-passes
test('exits 1 naming the common dir when run outside a git repository', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'no-repo-'))
  try {
    const r = runNode('check-review-gate-lock.mjs', [GUARD], {
      cwd: dir,
      timeout: 10_000,
      env: { ...CLEAN_ENV, GIT_CEILING_DIRECTORIES: path.dirname(dir) },
    })
    assert.equal(r.status, 1)
    assert.match(`${r.stdout}${r.stderr}`, /git common dir/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// GROUP: check-review-gate-lock-ignores-review-gate-root, check-review-gate-lock-empty-index-passes
test('exits 1 when the lock sits under REVIEW_GATE_ROOT, not the checkout', () => {
  // review-gate.js WRITES the lock under REVIEW_GATE_ROOT when set. If this guard resolved only
  // its own checkout it would find nothing and exit 0 with a round open — the two halves of one
  // gate disagreeing on where the lock lives (code-style.md §7).
  const checkout = makeRepo()
  const redirected = makeRepo()
  try {
    arm(redirected)
    const r = runNode('check-review-gate-lock.mjs', [GUARD], {
      cwd: checkout,
      timeout: 10_000,
      env: { ...CLEAN_ENV, REVIEW_GATE_ROOT: redirected },
    })
    assert.equal(r.status, 1)
    assert.match(`${r.stdout}${r.stderr}`, /plan-critic/)
  } finally {
    cleanup(checkout)
    cleanup(redirected)
  }
})

/** Write `rel` under `dir` and stage it. */
function stage(dir, rel, content = 'x\n') {
  const abs = path.join(dir, rel)
  mkdirSync(path.dirname(abs), { recursive: true })
  writeFileSync(abs, content)
  gitIn(dir, 'add', '--', rel)
}
const out = (r) => `${r.stdout}${r.stderr}`

// CONTROL: green
// GROUP: check-review-gate-lock-always-blocks, check-review-gate-lock-exempt-set-refused
test('exits 0 while locked when the only staged path is docs/x.md', () => {
  const dir = makeRepo()
  try {
    arm(dir)
    stage(dir, 'docs/x.md')
    assert.equal(run(dir).status, 0)
  } finally {
    cleanup(dir)
  }
})

// GROUP: check-review-gate-lock-always-blocks, check-review-gate-lock-exempt-set-refused
test('exits 0 while locked when the staged path is a spec-workflow tasks.md', () => {
  const dir = makeRepo()
  try {
    arm(dir)
    stage(dir, '.spec-workflow/specs/s/tasks.md')
    assert.equal(run(dir).status, 0)
  } finally {
    cleanup(dir)
  }
})

// GROUP: check-review-gate-lock-always-passes, check-review-gate-lock-exempt-all-passes
test('exits 1 naming the path while locked when a production path is staged', () => {
  const dir = makeRepo()
  try {
    arm(dir)
    stage(dir, 'apps/web/lib/foo.ts')
    const r = run(dir)
    assert.equal(r.status, 1)
    assert.match(out(r), /apps\/web\/lib\/foo\.ts/)
    assert.match(out(r), /plan-critic/)
  } finally {
    cleanup(dir)
  }
})

// GROUP: check-review-gate-lock-always-passes, check-review-gate-lock-exempt-all-passes
test('exits 1 while locked when an exempt and a production path are staged together', () => {
  const dir = makeRepo()
  try {
    arm(dir)
    stage(dir, 'docs/x.md')
    stage(dir, 'apps/web/lib/foo.ts')
    assert.equal(run(dir).status, 1)
  } finally {
    cleanup(dir)
  }
})

// GROUP: check-review-gate-lock-always-passes, check-review-gate-lock-empty-index-passes
test('exits 1 naming plan-critic while locked when the index is empty', () => {
  const dir = makeRepo()
  try {
    arm(dir)
    const r = run(dir)
    assert.equal(r.status, 1)
    assert.match(out(r), /plan-critic/)
  } finally {
    cleanup(dir)
  }
})

// GROUP: check-review-gate-lock-always-passes, check-review-gate-lock-exempt-all-passes, check-review-gate-lock-renames-detected
test('exits 1 while locked when a production file is renamed to an exempt .md path', () => {
  const dir = makeRepo()
  try {
    stage(dir, 'src/q.ts')
    gitIn(dir, 'commit', '-q', '-m', 'q')
    arm(dir)
    gitIn(dir, 'mv', 'src/q.ts', 'src/q.md')
    assert.equal(run(dir).status, 1)
  } finally {
    cleanup(dir)
  }
})

// GROUP: check-review-gate-lock-always-passes, check-review-gate-lock-always-blocks, check-review-gate-lock-exempt-all-passes, check-review-gate-lock-exempt-set-refused
test('in a linked worktree: exempt staged path exits 0, production staged path exits 1', () => {
  const dir = makeRepo()
  try {
    const wt = addWorktree(dir, 'wt', 'wt-branch')
    arm(dir)
    stage(wt, 'docs/x.md')
    assert.equal(run(wt).status, 0)
    stage(wt, 'a.ts')
    assert.equal(run(wt).status, 1)
  } finally {
    cleanup(dir)
  }
})

// GROUP: check-review-gate-lock-always-passes, check-review-gate-lock-always-blocks, check-review-gate-lock-exempt-all-passes, check-review-gate-lock-exempt-set-refused
test('.testkit.mjs is exempt only under .claude/hooks/', () => {
  const dir = makeRepo()
  try {
    arm(dir)
    stage(dir, 'src/x.testkit.mjs')
    assert.equal(run(dir).status, 1)
  } finally {
    cleanup(dir)
  }
  const dir2 = makeRepo()
  try {
    arm(dir2)
    stage(dir2, '.claude/hooks/x.testkit.mjs')
    assert.equal(run(dir2).status, 0)
  } finally {
    cleanup(dir2)
  }
})

// GROUP: check-review-gate-lock-always-passes, check-review-gate-lock-git-fail-passes
test('exits 1 naming the diff failure while locked when git diff --cached fails', () => {
  const dir = makeRepo()
  const junk = mkdtempSync(path.join(tmpdir(), 'junk-index-'))
  try {
    arm(dir)
    const idx = path.join(junk, 'index')
    writeFileSync(idx, 'not an index file')
    const r = runNode('check-review-gate-lock.mjs', [GUARD], {
      cwd: dir,
      timeout: 10_000,
      env: { ...CLEAN_ENV, GIT_INDEX_FILE: idx },
    })
    assert.equal(r.status, 1)
    assert.match(out(r), /diff/i)
  } finally {
    cleanup(dir)
    rmSync(junk, { recursive: true, force: true })
  }
})

const markerPath = (dir) => path.join(dir, '.claude', 'review-gate.replay-failed')
/** Write the replay-failed marker under `at`, naming `toplevel`. */
function plantMarker(at, toplevel) {
  mkdirSync(path.join(at, '.claude'), { recursive: true })
  writeFileSync(
    markerPath(at),
    JSON.stringify({ toplevel, branch: 'b', agent_id: 'a', output: 'replay failed' }),
  )
}

// GROUP: check-review-gate-lock-always-passes, check-review-gate-lock-marker-check-removed
test('exits 1 naming the marker and the file while a replay-failed marker exists with no lock', () => {
  const dir = makeRepo()
  try {
    plantMarker(dir, dir)
    stage(dir, 'apps/web/lib/foo.ts')
    const r = run(dir)
    assert.equal(r.status, 1)
    assert.match(out(r), /review-gate\.replay-failed/)
    assert.match(out(r), /apps\/web\/lib\/foo\.ts/)
    assert.match(out(r), /rm /)
  } finally {
    cleanup(dir)
  }
})

// GROUP: check-review-gate-lock-always-blocks, check-review-gate-lock-marker-check-removed
test('exits 0 with a replay-failed marker and no lock when only exempt paths are staged', () => {
  const dir = makeRepo()
  try {
    plantMarker(dir, dir)
    stage(dir, 'docs/x.md')
    stage(dir, '.claude/hooks/y.test.mjs')
    assert.equal(run(dir).status, 0)
  } finally {
    cleanup(dir)
  }
})

// GROUP: check-review-gate-lock-always-passes, check-review-gate-lock-marker-check-removed
test('exits 1 when the replay-failed marker sits under REVIEW_GATE_ROOT, not the checkout', () => {
  const checkout = makeRepo()
  const redirected = makeRepo()
  try {
    plantMarker(redirected, checkout)
    stage(checkout, 'apps/web/lib/foo.ts')
    const r = runNode('check-review-gate-lock.mjs', [GUARD], {
      cwd: checkout,
      timeout: 10_000,
      env: { ...CLEAN_ENV, REVIEW_GATE_ROOT: redirected },
    })
    assert.equal(r.status, 1)
    assert.match(out(r), /review-gate\.replay-failed/)
  } finally {
    cleanup(checkout)
    cleanup(redirected)
  }
})

// GROUP: check-review-gate-lock-always-blocks, check-review-gate-lock-marker-check-removed
test('exits 0 when the replay-failed marker names another checkout', () => {
  const dir = makeRepo()
  try {
    plantMarker(dir, '/elsewhere/other-worktree')
    stage(dir, 'apps/web/lib/foo.ts')
    assert.equal(run(dir).status, 0)
  } finally {
    cleanup(dir)
  }
})
