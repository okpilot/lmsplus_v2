// Run: node --test .claude/hooks/check-decisions-ledger.repo.test.mjs
//
// The commit-msg-mode git-facing paths of the decisions-ledger guard (Decision 86): the INDEX
// read, F1/F2 on a new ledger, and the absent-vs-fault probing. --base-mode tests live in
// check-decisions-ledger.base.test.mjs; pure decision logic in check-decisions-ledger.test.mjs.
//
// Every case is MUTATION-PINNED (code-style.md §7); the exact set each break reddens is DATA
// in check-decisions-ledger.mutations.json, re-derived by
// `node .claude/hooks/run-mutations.mjs --guard check-decisions-ledger`.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import {
  GOOD_REASON,
  GUARD,
  LEDGER_V1,
  LIMITS_V1,
  withRepo,
} from './check-decisions-ledger.testkit.mjs'
import { runNode } from './spawn.testkit.mjs'

const EDITED_14 =
  '# Decisions\n\n> rule text\n\n## 14 — 2026-03-11 — first decision, EDITED.\n## 15 — 2026-03-11 — second decision.\n'

/** Point `origin/master` at HEAD when it is absent and HEAD exists (the usual fixture shape). */
function ensureOrigin({ git }) {
  try {
    git('rev-parse', '--verify', '--quiet', 'refs/remotes/origin/master')
  } catch {
    try {
      git('update-ref', 'refs/remotes/origin/master', 'HEAD')
    } catch {
      // unborn HEAD: no ref to point at
    }
  }
}

/** Run the commit-msg-mode guard in `dir` against a message file holding `message`. */
function runCommitMsg(r, message, { origin = true } = {}) {
  const { dir } = r
  if (origin) ensureOrigin(r)
  const msgPath = join(dir, '.git', 'COMMIT_EDITMSG_TEST')
  writeFileSync(msgPath, message)
  const { status, stderr, stdout } = runNode('check-decisions-ledger', [GUARD, msgPath], {
    cwd: dir,
  })
  return { status, stderr, stdout }
}

// ---------------------------------------------------------------- commit-msg mode

// CONTROL: red
// GROUP: check-decisions-ledger-always-passes, commitmsg-index-read-swapped
test('blocks an edit to an existing line staged for commit', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.write(
      'docs/decisions.md',
      '# Decisions\n\n> rule text\n\n## 14 — 2026-03-11 — first decision, EDITED.\n## 15 — 2026-03-11 — second decision.\n',
    )
    r.git('add', '-A')
    // MUTATION: swap readIndex for readAtTree('HEAD', ...) as NEW → the staged edit is
    // invisible (NEW reads the unedited HEAD copy), and every editing commit passes clean.
    const res = runCommitMsg(r, 'fix: reword decision 14\n')
    assert.equal(res.status, 1)
    assert.match(res.stderr, /## 14 — body edited/)
  }))

// CONTROL: green
// GROUP: check-decisions-ledger-always-blocks
test('allows appending a new decision line', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.write('docs/decisions.md', `${LEDGER_V1}## 16 — 2026-03-12 — a new decision.\n`)
    r.git('add', '-A')
    assert.equal(runCommitMsg(r, 'chore: append decision 16\n').status, 0)
  }))

// GROUP: commitmsg-note-drops-unused
test('a waiver on a newly appended line is reported as matching no finding', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.write('docs/decisions.md', `${LEDGER_V1}## 16 — 2026-03-12 — a new decision.\n`)
    r.git('add', '-A')
    // MUTATION: drop the unused-waiver note in commit-msg mode → the waiver nothing needed is
    // not reported.
    const res = runCommitMsg(
      r,
      `chore: append decision 16\n\nLedger-edit-ok: 16 — ${GOOD_REASON}\n`,
    )
    assert.equal(res.status, 0)
    assert.match(res.stderr, /matched no finding[^\n]*: 16/)
  }))

// GROUP: check-decisions-ledger-always-blocks
test('allows appending a marker to an existing line', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.write(
      'docs/decisions.md',
      '# Decisions\n\n> rule text\n\n## 14 — 2026-03-11 — first decision.\n## 15 — 2026-03-11 — second decision. Superseded by 16.\n## 16 — 2026-03-12 — third decision.\n',
    )
    r.git('add', '-A')
    assert.equal(runCommitMsg(r, 'chore: decision 16 supersedes 15\n').status, 0)
  }))

// GROUP: check-decisions-ledger-always-passes
test('blocks changing an existing marker to a different number', () =>
  withRepo((r) => {
    r.write(
      'docs/decisions.md',
      '# Decisions\n\n> rule text\n\n## 14 — 2026-03-11 — first.\n## 15 — 2026-03-11 — second. Superseded by 16.\n',
    )
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.write(
      'docs/decisions.md',
      '# Decisions\n\n> rule text\n\n## 14 — 2026-03-11 — first.\n## 15 — 2026-03-11 — second. Superseded by 99.\n',
    )
    r.git('add', '-A')
    const res = runCommitMsg(r, 'chore: oops\n')
    assert.equal(res.status, 1)
    assert.match(res.stderr, /## 15 — lost marker/)
  }))

// GROUP: check-decisions-ledger-always-blocks
test('a Ledger-edit-ok trailer waives the edit it names', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.write(
      'docs/decisions.md',
      '# Decisions\n\n> rule text\n\n## 14 — 2026-03-11 — first decision, EDITED.\n## 15 — 2026-03-11 — second decision.\n',
    )
    r.git('add', '-A')
    const res = runCommitMsg(r, `fix: reword decision 14\n\nLedger-edit-ok: 14 — ${GOOD_REASON}\n`)
    assert.equal(res.status, 0)
  }))

// GROUP: check-decisions-ledger-always-passes, waiver-reason-length-check-dropped, min-reason-lowered, unborn-head-not-treated-as-absent
test('an unusable waiver reason still blocks the commit', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.write(
      'docs/decisions.md',
      '# Decisions\n\n> rule text\n\n## 14 — 2026-03-11 — first decision, EDITED.\n## 15 — 2026-03-11 — second decision.\n',
    )
    r.git('add', '-A')
    // MUTATION: drop the letters floor → a reason of fewer than 20 letters waives
    // the edit.
    const res = runCommitMsg(r, 'fix: reword decision 14\n\nLedger-edit-ok: 14 — too short\n')
    assert.equal(res.status, 1)
    assert.match(res.stderr, /unusable Ledger-edit-ok trailer/)
  }))

// GROUP: check-decisions-ledger-always-passes, waiver-reason-length-check-dropped, letter-count-counts-punctuation, unborn-head-not-treated-as-absent
test('a punctuation-only waiver reason still blocks the commit', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.write('docs/decisions.md', EDITED_14.replace('EDITED', 'EDITED AGAIN'))
    r.git('add', '-A')
    // MUTATION: count every non-space character instead of letters → twenty dots waive the edit.
    const res = runCommitMsg(
      r,
      'fix: reword decision 14\n\nLedger-edit-ok: 14 — ....................\n',
    )
    assert.equal(res.status, 1)
    assert.match(res.stderr, /unusable Ledger-edit-ok trailer/)
  }))

test('reads the ledger from the INDEX, ignoring an unstaged working-tree edit', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    // Edit ONLY on disk, never staged. The guard must see the STAGED (unedited) copy.
    r.write(
      'docs/decisions.md',
      '# Decisions\n\n> rule text\n\n## 14 — 2026-03-11 — first decision, EDITED ON DISK ONLY.\n## 15 — 2026-03-11 — second decision.\n',
    )
    assert.equal(runCommitMsg(r, 'chore: unrelated\n').status, 0)
  }))

// ---------------------------------------------------------------- format / numbering (F1/F2), not waivable

// GROUP: check-decisions-ledger-always-passes
test('blocks a malformed new entry line even with a matching waiver token', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.write('docs/decisions.md', `${LEDGER_V1}## 16 2026-03-12 missing dashes\n`)
    r.git('add', '-A')
    const res = runCommitMsg(r, `chore: append\n\nLedger-edit-ok: 16 — ${GOOD_REASON}\n`)
    assert.equal(res.status, 1)
    assert.match(res.stderr, /malformed entry line/)
  }))

test('blocks a numbering gap in a newly appended line', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.write('docs/decisions.md', `${LEDGER_V1}## 20 — 2026-03-12 — a gap.\n`)
    r.git('add', '-A')
    const res = runCommitMsg(r, 'chore: append\n')
    assert.equal(res.status, 1)
    assert.match(res.stderr, /## 20 follows ## 15, expected ## 16/)
  }))

// ---------------------------------------------------------------- absent-vs-fault

test('a file deletion is blocked', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.git('rm', '-q', 'docs/decisions.md')
    const res = runCommitMsg(r, 'chore: remove\n')
    assert.equal(res.status, 1)
    assert.match(res.stderr, /deleted/)
  }))

// GROUP: unborn-head-not-treated-as-absent, commitmsg-unborn-branch-dropped
test('commit-msg mode on the FIRST commit (unborn HEAD) runs F1/F2 with no immutability check', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    // MUTATION: let refExists('HEAD') throw instead of returning false on an unborn HEAD →
    // the very first commit ever made to this file aborts at exit 2 instead of running clean.
    assert.equal(runCommitMsg(r, 'chore: add ledger\n').status, 0)
  }))

// ---------------------------------------------------------------- commit-msg mode: merge-base reference

/** `init` ledger on master, origin/master at it, then a `work` branch. */
function branchFromOrigin(r) {
  r.write('docs/decisions.md', LEDGER_V1)
  r.git('add', '-A')
  r.git('commit', '-qm', 'init')
  r.git('branch', '-m', 'master')
  r.git('update-ref', 'refs/remotes/origin/master', 'HEAD')
  r.git('checkout', '-qb', 'work')
}

// GROUP: commitmsg-old-is-head
test('a self-edit of a line added earlier on the branch passes without a trailer', () =>
  withRepo((r) => {
    branchFromOrigin(r)
    r.write('docs/decisions.md', `${LEDGER_V1}## 16 — 2026-03-12 — a branch decision.\n`)
    r.git('add', '-A')
    r.git('commit', '-qm', 'chore: append decision 16')
    r.write('docs/decisions.md', `${LEDGER_V1}## 16 — 2026-03-12 — a branch decision, reworded.\n`)
    r.git('add', '-A')
    assert.equal(runCommitMsg(r, 'chore: reword decision 16\n').status, 0)
  }))

// GROUP: commitmsg-old-is-head, check-decisions-ledger-always-passes
test('an edit of a line present at the merge-base fails without a trailer', () =>
  withRepo((r) => {
    branchFromOrigin(r)
    r.write('docs/decisions.md', `${LEDGER_V1}## 16 — 2026-03-12 — a branch decision.\n`)
    r.git('add', '-A')
    r.git('commit', '-qm', 'chore: append decision 16')
    r.write(
      'docs/decisions.md',
      EDITED_14.replace(/\n$/, '\n## 16 — 2026-03-12 — a branch decision.\n'),
    )
    r.git('add', '-A')
    const res = runCommitMsg(r, 'fix: reword decision 14\n')
    assert.equal(res.status, 1)
    assert.match(res.stderr, /## 14 — body edited/)
  }))

// GROUP: commitmsg-range-messages-dropped, parseledger-blank-lines-not-skipped, unborn-head-not-treated-as-absent, check-decisions-ledger-always-blocks
test('a waiver carried by an earlier branch commit still covers its edit', () =>
  withRepo((r) => {
    branchFromOrigin(r)
    r.write('docs/decisions.md', EDITED_14)
    r.git('add', '-A')
    r.git('commit', '-qm', `fix: reword decision 14\n\nLedger-edit-ok: 14 — ${GOOD_REASON}`)
    r.write('docs/decisions.md', `${EDITED_14}## 16 — 2026-03-12 — a branch decision.\n`)
    r.git('add', '-A')
    // MUTATION: drop the range messages → the later commit's own message holds no waiver and
    // decision 14's edit blocks it.
    assert.equal(runCommitMsg(r, 'chore: append decision 16\n').status, 0)
  }))

// GROUP: commitmsg-origin-fault-swallowed
test('a staged ledger with no origin/master exits 2', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.write('docs/decisions.md', EDITED_14)
    r.git('add', '-A')
    const res = runCommitMsg(r, 'fix: reword decision 14\n', { origin: false })
    assert.equal(res.status, 2)
    assert.match(res.stderr, /origin\/master/)
  }))

// GROUP: commitmsg-origin-resolved-eagerly
test('a commit that does not touch the ledger passes with no origin/master', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.write('README.md', 'unrelated\n')
    r.git('add', '-A')
    assert.equal(runCommitMsg(r, 'chore: readme\n', { origin: false }).status, 0)
  }))

// ---------------------------------------------------------------- commit-msg mode during a merge (skipped, #1350)

// GROUP: mergehead-skip-dropped
test('a clean merge auto-adopting an already-waived incoming edit passes', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')
    r.git('branch', '-m', 'master')
    r.git('checkout', '-qb', 'feature')
    r.write(
      'docs/decisions.md',
      '# Decisions\n\n> rule text\n\n## 14 — 2026-03-11 — first decision, FEATURE EDIT.\n## 15 — 2026-03-11 — second decision.\n',
    )
    r.git('add', '-A')
    // The edit on `feature` already passed its OWN commit-msg gate with a waiver, historically.
    r.git('commit', '-qm', `fix: reword decision 14\n\nLedger-edit-ok: 14 — ${GOOD_REASON}`)
    r.git('checkout', '-q', 'master')
    r.write('README.md', 'unrelated master change\n')
    r.git('add', '-A')
    r.git('commit', '-qm', 'unrelated master work')
    // MUTATION: drop the MERGE_HEAD skip → the incoming edit reads as new against HEAD and
    // blocks the auto-generated merge commit.
    r.git('merge', '--no-ff', '--no-commit', 'feature')
    const res = runCommitMsg(r, "Merge branch 'feature'\n")
    assert.equal(res.status, 0)
  }))

// ---------------------------------------------------------------- CLI usage

// GROUP: usage-check-dropped
test('exits 2 on an unrecognised argument shape', () =>
  withRepo((r) => {
    const res = runNode('check-decisions-ledger', [GUARD, '--bogus'], { cwd: r.dir })
    assert.equal(res.status, 2)
    assert.match(res.stderr, /usage:/)
  }))

// ---------------------------------------------------------------- the limitations ledger (#2162)

/** Commit both ledgers and point `origin/master` at that commit. */
function seedBoth(r, decisions = LEDGER_V1) {
  r.write('docs/decisions.md', decisions)
  r.write('docs/limitations.md', LIMITS_V1)
  r.git('add', '-A')
  r.git('commit', '-qm', 'init')
  ensureOrigin(r)
}

/** Stage both ledgers as given and run the commit-msg guard. */
function stageBoth(r, { decisions = LEDGER_V1, limits = LIMITS_V1 }, message = 'docs: change\n') {
  r.write('docs/decisions.md', decisions)
  r.write('docs/limitations.md', limits)
  r.git('add', '-A')
  return runCommitMsg(r, message)
}

const ENDED_L1 = LIMITS_V1.replace('first limit.', 'first limit. Ended by #12.')

// GROUP: check-decisions-ledger-always-passes, check-decisions-ledger-always-blocks, limitations-ledger-not-checked, ended-marker-allowed-in-decisions, limitations-marker-without-prefix, limitations-marker-kinds-mixed, limitations-amended-marker-dropped, limitations-marker-list-dropped, limitations-marker-anchor-not-end-of-line, marker-loop-single-pass
test('a limitation line can only gain a marker, and only a limitation can be marked as ended', () =>
  withRepo((r) => {
    seedBoth(r)

    const edited = stageBoth(r, {
      limits: LIMITS_V1.replace('first limit.', 'first limit, EDITED.'),
    })
    assert.equal(edited.status, 1)
    assert.match(edited.stderr, /## L1 — body edited/)

    assert.equal(stageBoth(r, { limits: ENDED_L1 }).status, 0)

    const superseded = LIMITS_V1.replace(
      'first limit.',
      'first limit. Superseded by L2. Amended by L1, L2.',
    )
    assert.equal(stageBoth(r, { limits: superseded }).status, 0)

    const bare = stageBoth(r, {
      limits: LIMITS_V1.replace('first limit.', 'first limit. Amended by 413.'),
    })
    assert.equal(bare.status, 1)
    assert.match(bare.stderr, /## L1 — body edited/)

    for (const marker of ['Ended by L2.', 'Superseded by #12.', 'Ended by #12. More.']) {
      const mixed = stageBoth(r, {
        limits: LIMITS_V1.replace('first limit.', `first limit. ${marker}`),
      })
      assert.equal(mixed.status, 1, marker)
      assert.match(mixed.stderr, /## L1 — body edited/)
    }

    const endedDecision = stageBoth(r, {
      decisions: LEDGER_V1.replace('first decision.', 'first decision. Ended by #12.'),
    })
    assert.equal(endedDecision.status, 1)
    assert.match(endedDecision.stderr, /## 14 — body edited/)

    stageBoth(r, { limits: ENDED_L1 })
    r.git('commit', '-qm', 'docs: L1 ended')
    r.git('update-ref', 'refs/remotes/origin/master', 'HEAD')
    const renumbered = stageBoth(r, { limits: ENDED_L1.replace('#12', '#13') })
    assert.equal(renumbered.status, 1)
    assert.match(renumbered.stderr, /## L1 — lost marker/)
  }))

// GROUP: check-decisions-ledger-always-passes, check-decisions-ledger-always-blocks, limitations-ledger-not-checked, waiver-prefix-ignored, used-waiver-reported-by-other-ledger
test('a waiver covers only the line or header of the ledger that it names', () =>
  withRepo((r) => {
    const decisions =
      '# Decisions\n\n> rule text\n\n## 1 — 2026-03-11 — first decision.\n## 2 — 2026-03-11 — second decision.\n'
    seedBoth(r, decisions)
    const waive = (token) => `Ledger-edit-ok: ${token} — ${GOOD_REASON}\n`
    const bothEdited = {
      decisions: decisions.replace('first decision.', 'first decision, EDITED.'),
      limits: LIMITS_V1.replace('first limit.', 'first limit, EDITED.'),
    }

    const decisionOnly = stageBoth(r, bothEdited, `docs: change\n\n${waive('1')}`)
    assert.equal(decisionOnly.status, 1)
    assert.match(decisionOnly.stderr, /## L1 — body edited/)
    assert.doesNotMatch(decisionOnly.stderr, /## 1 — body edited/)

    const limitOnly = stageBoth(r, bothEdited, `docs: change\n\n${waive('L1')}`)
    assert.equal(limitOnly.status, 1)
    assert.match(limitOnly.stderr, /## 1 — body edited/)
    assert.doesNotMatch(limitOnly.stderr, /## L1 — body edited/)

    const both = stageBoth(r, bothEdited, `docs: change\n\n${waive('1')}${waive('L1')}`)
    assert.equal(both.status, 0, both.stderr)
    assert.doesNotMatch(both.stderr, /matched no finding/)

    const limitsHeader = { decisions, limits: LIMITS_V1.replace('> rule text', '> new rule') }
    assert.equal(stageBoth(r, limitsHeader, `docs: change\n\n${waive('header')}`).status, 1)
    const named = stageBoth(r, limitsHeader, `docs: change\n\n${waive('limitations-header')}`)
    assert.equal(named.status, 0, named.stderr)
    assert.doesNotMatch(named.stderr, /matched no finding/)

    const decisionsHeader = { decisions: decisions.replace('> rule text', '> new rule') }
    const wrong = stageBoth(r, decisionsHeader, `docs: change\n\n${waive('limitations-header')}`)
    assert.equal(wrong.status, 1)
  }))

// GROUP: check-decisions-ledger-always-passes, check-decisions-ledger-always-blocks, limitations-ledger-not-checked
test('a new limitations file is checked for form and numbering, and cannot be deleted', () =>
  withRepo((r) => {
    r.write('docs/decisions.md', LEDGER_V1)
    r.git('add', '-A')
    r.git('commit', '-qm', 'init')

    const gap = stageBoth(r, { limits: LIMITS_V1.replace('## L2', '## L3') })
    assert.equal(gap.status, 1)
    assert.match(gap.stderr, /## L3 follows ## L1, expected ## L2/)

    const noPrefix = stageBoth(r, { limits: LIMITS_V1.replace('## L2', '## 2') })
    assert.equal(noPrefix.status, 1)
    assert.match(noPrefix.stderr, /malformed entry line/)

    assert.equal(stageBoth(r, {}).status, 0)

    r.git('commit', '-qm', 'docs: add limitations')
    r.git('update-ref', 'refs/remotes/origin/master', 'HEAD')
    r.git('rm', '-q', 'docs/limitations.md')
    const deleted = runCommitMsg(r, 'chore: remove\n')
    assert.equal(deleted.status, 1)
    assert.match(deleted.stderr, /limitations\.md[^\n]*deleted|deleted[^\n]*limitations\.md/)
  }))
