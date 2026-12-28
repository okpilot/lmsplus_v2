// Run: node --test .claude/hooks/check-decisions-ledger.base.test.mjs
//
// The --base-mode git-facing paths of the decisions-ledger guard (Decision 86): the
// merge-base ledger read and the range's waivers. Fixtures: check-decisions-ledger.testkit.mjs.
//
// Every case is MUTATION-PINNED (code-style.md §7); the exact set each break reddens is DATA
// in check-decisions-ledger.mutations.json, re-derived by
// `node .claude/hooks/run-mutations.mjs --guard check-decisions-ledger`.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  GOOD_REASON,
  GUARD,
  LEDGER_V1,
  LIMITS_V1,
  withRepo,
} from './check-decisions-ledger.testkit.mjs'
import { runNode } from './spawn.testkit.mjs'

/** Run the --base-mode guard in `dir`. */
function runBase({ dir }, ref) {
  const { status, stderr, stdout } = runNode('check-decisions-ledger', [GUARD, '--base', ref], {
    cwd: dir,
  })
  return { status, stderr, stdout }
}

// ---------------------------------------------------------------- --base mode: range unit

// CONTROL: red
// GROUP: check-decisions-ledger-always-passes
test('--base catches an edit made in a middle commit of the range', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.git('branch', '-m', 'master')
    r.git('checkout', '-qb', 'work')
    r.write('README.md', 'unrelated\n')
    r.git('add', '-A')
    r.git('commit', '-qm', 'unrelated change')
    r.write(
      'docs/decisions.md',
      '# Decisions\n\n> rule text\n\n## 14 — 2026-03-11 — first decision, EDITED.\n## 15 — 2026-03-11 — second decision.\n',
    )
    r.git('add', '-A')
    r.git('commit', '-qm', 'edit decision 14')
    r.write('README.md', 'unrelated, again\n')
    r.git('add', '-A')
    r.git('commit', '-qm', 'more unrelated work')
    const res = runBase(r, 'master')
    assert.equal(res.status, 1)
    assert.match(res.stderr, /## 14 — body edited/)
  }))

// CONTROL: green
// GROUP: check-decisions-ledger-always-blocks
test('--base is clean across a range of commits that never touch decisions.md after init', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.git('branch', '-m', 'master')
    r.git('checkout', '-qb', 'work')
    r.write('README.md', 'a\n')
    r.git('add', '-A')
    r.git('commit', '-qm', 'one')
    r.write('README.md', 'b\n')
    r.git('add', '-A')
    r.git('commit', '-qm', 'two')
    assert.equal(runBase(r, 'master').status, 0)
  }))

test('a waived edit passes --base', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.git('branch', '-m', 'master')
    r.git('checkout', '-qb', 'work')
    r.write(
      'docs/decisions.md',
      '# Decisions\n\n> rule text\n\n## 14 — 2026-03-11 — first decision, EDITED.\n## 15 — 2026-03-11 — second decision.\n',
    )
    r.git('add', '-A')
    r.git('commit', '-qm', `fix: reword decision 14\n\nLedger-edit-ok: 14 — ${GOOD_REASON}`)
    const res = runBase(r, 'master')
    assert.equal(res.status, 0)
  }))

test('a waiver in a non-last commit of the range still waives its own edit', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.git('branch', '-m', 'master')
    r.git('checkout', '-qb', 'work')
    r.write(
      'docs/decisions.md',
      '# Decisions\n\n> rule text\n\n## 14 — 2026-03-11 — first decision, EDITED.\n## 15 — 2026-03-11 — second decision.\n',
    )
    r.git('add', '-A')
    // Waiver in the FIRST (non-last) commit of the range.
    r.git('commit', '-qm', `fix: reword decision 14\n\nLedger-edit-ok: 14 — ${GOOD_REASON}`)
    r.write(
      'docs/decisions.md',
      '# Decisions\n\n> rule text\n\n## 14 — 2026-03-11 — first decision, EDITED.\n## 15 — 2026-03-11 — second decision.\n## 16 — 2026-03-12 — a new decision.\n',
    )
    r.git('add', '-A')
    r.git('commit', '-qm', 'chore: append decision 16')
    const res = runBase(r, 'master')
    assert.equal(res.status, 0)
  }))

// GROUP: base-waivers-dropped
test('a waiver trailer in a later commit covers an edit made in an earlier commit', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.git('branch', '-m', 'master')
    r.git('checkout', '-qb', 'work')
    r.write(
      'docs/decisions.md',
      '# Decisions\n\n> rule text\n\n## 14 — 2026-03-11 — first decision, EDITED.\n## 15 — 2026-03-11 — second decision.\n',
    )
    r.git('add', '-A')
    r.git('commit', '-qm', 'edit decision 14')
    r.write('README.md', 'unrelated\n')
    r.git('add', '-A')
    r.git('commit', '-qm', `chore: unrelated\n\nLedger-edit-ok: 14 — ${GOOD_REASON}`)
    assert.equal(runBase(r, 'master').status, 0)
  }))

// ---------------------------------------------------------------- CLI usage / git faults

test('exits 2 when --base is given no ref', () =>
  withRepo((r) => {
    const res = runNode('check-decisions-ledger', [GUARD, '--base'], { cwd: r.dir })
    assert.equal(res.status, 2)
    assert.match(res.stderr, /--base requires a ref/)
  }))

// GROUP: top-level-catch-exit-code
test('--base against a ref that does not exist is a git fault, not a usage error — exits 2', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    // MUTATION: change the top-level catch's exit(2) to exit(0) → a git command that fails
    // outright (unresolvable base ref, not merely absent) is swallowed as a clean run instead
    // of blocking with "check could not run".
    const res = runNode('check-decisions-ledger', [GUARD, '--base', 'this-ref-does-not-exist'], {
      cwd: r.dir,
    })
    assert.equal(res.status, 2)
    assert.match(res.stderr, /check could not run/)
  }))

test('an edit then a restore across two commits is clean (the range is diffed end to end)', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.git('branch', '-m', 'master')
    r.git('checkout', '-qb', 'work')
    r.write(
      'docs/decisions.md',
      '# Decisions\n\n> rule text\n\n## 14 — 2026-03-11 — first decision, EDITED.\n## 15 — 2026-03-11 — second decision.\n',
    )
    r.git('add', '-A')
    r.git('commit', '-qm', 'edit decision 14')
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'revert the edit')
    assert.equal(runBase(r, 'master').status, 0)
  }))

// GROUP: base-merges-counted
test('a Ledger-edit-ok trailer on a merge commit does not waive', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.git('branch', '-m', 'master')
    r.git('checkout', '-qb', 'work')
    r.write(
      'docs/decisions.md',
      '# Decisions\n\n> rule text\n\n## 14 — 2026-03-11 — first decision, EDITED.\n## 15 — 2026-03-11 — second decision.\n',
    )
    r.git('add', '-A')
    r.git('commit', '-qm', 'edit decision 14')
    r.git('checkout', '-q', 'master')
    r.write('README.md', 'master work\n')
    r.git('add', '-A')
    r.git('commit', '-qm', 'master work')
    r.git('checkout', '-q', 'work')
    r.git('merge', '-q', '--no-ff', 'master', '-m', `merge\n\nLedger-edit-ok: 14 — ${GOOD_REASON}`)
    assert.equal(runBase(r, 'master').status, 1)
  }))

// GROUP: base-old-is-merge-base
test('a line added to the base after the fork is not read as removed', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.git('branch', '-m', 'master')
    r.git('checkout', '-qb', 'work')
    r.write('README.md', 'branch work\n')
    r.git('add', '-A')
    r.git('commit', '-qm', 'branch work')
    r.git('checkout', '-q', 'master')
    r.write('docs/decisions.md', `${LEDGER_V1}## 16 — 2026-03-12 — a master decision.\n`)
    r.git('add', '-A')
    r.git('commit', '-qm', 'master decision')
    r.git('checkout', '-q', 'work')
    assert.equal(runBase(r, 'master').status, 0)
  }))

// ---------------------------------------------------------------- --base-merge-parent (#2026)

const MP = '--base-merge-parent'
const HEADER_EDIT_MASTER = LEDGER_V1.replace('# Decisions', '# Decisions (master)')
const HEADER_EDIT_PR = LEDGER_V1.replace('> rule text', '> rule text, PR edit')
const EDIT_14 = LEDGER_V1.replace('first decision.', 'first decision, EDITED.')

function runArgs({ dir }, args) {
  const { status, stderr, stdout } = runNode('check-decisions-ledger', [GUARD, ...args], {
    cwd: dir,
  })
  return { status, stderr, stdout }
}

function commitAll(r, msg) {
  r.git('add', '-A')
  r.git('commit', '-qm', msg)
}

/** Mimic the pull_request checkout: detached merge of `work` (PR) into advanced master. Returns the old base sha. */
function mergeCheckout(r, { pr, master, masterMsg = 'master work' }) {
  r.write('docs/decisions.md', LEDGER_V1)
  commitAll(r, 'init')
  const oldBase = r.git('rev-parse', 'HEAD').trim()
  r.git('checkout', '-qb', 'work')
  pr()
  r.git('checkout', '-q', oldBase)
  master(masterMsg)
  r.git('merge', '-q', '--no-ff', 'work', '-m', 'Merge work into master')
  return oldBase
}

// GROUP: check-decisions-ledger-always-passes, check-decisions-ledger-always-blocks, i2-body-check-dropped, merge-parent-flag-ignored, merge-parent-uses-second-parent
test('--base-merge-parent on a merge commit ignores a newer master ledger edit', () =>
  withRepo((r) => {
    const oldBase = mergeCheckout(r, {
      pr: () => {
        r.write('README.md', 'pr work\n')
        commitAll(r, 'pr work')
      },
      master: (msg) => {
        r.write('docs/decisions.md', EDIT_14)
        commitAll(r, msg)
      },
    })
    assert.equal(runArgs(r, ['--base', oldBase]).status, 1)
    const res = runArgs(r, [MP])
    assert.equal(res.status, 0, res.stderr)
  }))

// GROUP: parseledger-blank-lines-not-skipped, check-decisions-ledger-always-passes, check-decisions-ledger-always-blocks, header-token-not-waivable, i3-header-check-dropped, base-waivers-dropped, merge-parent-flag-ignored, merge-parent-uses-second-parent
test('--base-merge-parent does not let a master-side waiver trailer waive the PR edit', () =>
  withRepo((r) => {
    const oldBase = mergeCheckout(r, {
      pr: () => {
        r.write('docs/decisions.md', HEADER_EDIT_PR)
        commitAll(r, 'pr edits header')
      },
      master: () => {
        r.write('docs/decisions.md', HEADER_EDIT_MASTER)
        commitAll(r, `master header\n\nLedger-edit-ok: header — ${GOOD_REASON}`)
      },
    })
    assert.equal(runArgs(r, ['--base', oldBase]).status, 0)
    assert.equal(runArgs(r, [MP]).status, 1)
  }))

// GROUP: check-decisions-ledger-always-passes, i2-body-check-dropped, merge-parent-flag-ignored, merge-parent-uses-second-parent
test('--base-merge-parent still catches the PR own ledger edit in a merge checkout', () =>
  withRepo((r) => {
    mergeCheckout(r, {
      pr: () => {
        r.write('docs/decisions.md', EDIT_14)
        commitAll(r, 'pr edits 14')
      },
      master: () => {
        r.write('README.md', 'master\n')
        commitAll(r, 'master work')
      },
    })
    const res = runArgs(r, [MP])
    assert.equal(res.status, 1)
    assert.match(res.stderr, /body edited/)
  }))

// GROUP: unborn-head-not-treated-as-absent, top-level-catch-exit-code, merge-parent-flag-ignored, merge-parent-no-merge-check
test('--base-merge-parent exits 2 on a non-merge HEAD', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    commitAll(r, 'init')
    r.write('README.md', 'x\n')
    commitAll(r, 'second')
    const res = runArgs(r, [MP])
    assert.equal(res.status, 2)
    assert.match(res.stderr, /not a merge commit/)
  }))

// GROUP: check-decisions-ledger-always-blocks, merge-parent-flag-ignored, merge-parent-usage-lax
test('--base-merge-parent combined with --base or a value exits 2 usage', () =>
  withRepo((r) => {
    mergeCheckout(r, {
      pr: () => {
        r.write('README.md', 'pr\n')
        commitAll(r, 'pr')
      },
      master: () => {
        r.write('README.md2', 'm\n')
        commitAll(r, 'm')
      },
    })
    assert.equal(runArgs(r, [MP]).status, 0)
    assert.equal(runArgs(r, [MP, '--base', 'HEAD^1']).status, 2)
    assert.equal(runArgs(r, ['--base', 'HEAD^1', MP]).status, 2)
    assert.equal(runArgs(r, [MP, 'HEAD^1']).status, 2)
  }))

// ---------------------------------------------------------------- the limitations ledger (#2162)

const EDIT_L1 = LIMITS_V1.replace('first limit.', 'first limit, EDITED.')

/** Both ledgers on `master`, then a `work` branch with the given limitations committed. */
function branchWithBoth(r, limits) {
  r.write('docs/decisions.md', LEDGER_V1)
  r.write('docs/limitations.md', LIMITS_V1)
  commitAll(r, 'init')
  r.git('branch', '-m', 'master')
  r.git('checkout', '-qb', 'work')
  r.write('docs/limitations.md', limits)
  commitAll(r, 'edit limitations')
}

// GROUP: check-decisions-ledger-always-passes, check-decisions-ledger-always-blocks, limitations-ledger-not-checked
test('both range modes refuse an edited limitation, and its waiver passes', () =>
  withRepo((r) => {
    branchWithBoth(r, EDIT_L1)
    const range = runArgs(r, ['--base', 'master'])
    assert.equal(range.status, 1)
    assert.match(range.stderr, /## L1 — body edited/)

    r.git('checkout', '-q', '--detach', 'master')
    r.write('README.md', 'master work\n')
    commitAll(r, 'master work')
    r.git('merge', '-q', '--no-ff', 'work', '-m', 'Merge work into master')
    const merged = runArgs(r, [MP])
    assert.equal(merged.status, 1)
    assert.match(merged.stderr, /## L1 — body edited/)

    r.git('checkout', '-q', 'work')
    r.git('commit', '-q', '--allow-empty', '-m', `waive\n\nLedger-edit-ok: L1 — ${GOOD_REASON}`)
    const waived = runArgs(r, ['--base', 'master'])
    assert.equal(waived.status, 0, waived.stderr)
  }))
