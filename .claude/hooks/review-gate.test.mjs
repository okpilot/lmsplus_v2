// Unit test for the review-gate hook (PostToolUse Agent + PreToolUse Edit|Write). Run:
//   node .claude/hooks/review-gate.test.mjs
// Spawns the real hook as a child process and feeds the Claude Code hook payload
// on STDIN — the channel the harness actually uses — so these tests pin the
// input contract and gate-state behaviour, not just the pattern matching.
import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  addWorktree,
  arm,
  armingTemplateTypes,
  briefFor,
  cleanup,
  dispatch,
  gitIn,
  HOOK,
  isArmed,
  lockEntries,
  makeDir,
  makeRepo,
  notebookPayload,
  payload,
  prodEdit,
  runHook,
  runUnresolvable,
  TIMEOUT_MS,
  useRealPipeline,
} from './review-gate.testkit.mjs'
import { runNode } from './spawn.testkit.mjs'

const HOOKS_DIR = path.dirname(fileURLToPath(import.meta.url))

// --- No gate state ---

// CONTROL: green
// GROUP: review-gate-always-blocks
test('allows any edit when no gate state exists', () => {
  const dir = makeDir()
  try {
    assert.equal(prodEdit(dir).status, 0)
  } finally {
    cleanup(dir)
  }
})

// --- Armed — production files are blocked ---

// CONTROL: red
// GROUP: review-gate-always-passes
test('blocks a production edit after a review round until plan-critic is dispatched', () => {
  const dir = makeDir()
  try {
    arm(dir)
    const r = prodEdit(dir)
    assert.equal(r.status, 2)
    assert.match(r.stderr, /BLOCKED/)
    assert.match(r.stderr, /plan-critic/)
  } finally {
    cleanup(dir)
  }
})

// --- Arm and unlock through Agent events ---

// GROUP: review-gate-no-arm
test('sets the lock when a gate-round agent is dispatched', () => {
  const dir = makeDir()
  try {
    assert.equal(dispatch(dir, 'doc-updater').status, 0)
    assert.equal(isArmed(dir), true)
    assert.equal(prodEdit(dir).status, 2)
  } finally {
    cleanup(dir)
  }
})

// GROUP: review-gate-no-arm
test('sets the lock when a conditional agent is dispatched', () => {
  const dir = makeDir()
  try {
    assert.equal(dispatch(dir, 'red-team').status, 0)
    assert.equal(prodEdit(dir).status, 2)
  } finally {
    cleanup(dir)
  }
})

test('leaves the lock unarmed when a tests-first agent (test-author) is dispatched', () => {
  const dir = makeDir()
  try {
    assert.equal(dispatch(dir, 'test-author').status, 0)
    assert.equal(isArmed(dir), false)
    assert.equal(prodEdit(dir).status, 0)
  } finally {
    cleanup(dir)
  }
})

test('arms on a gate-round dispatch where the same fixture leaves a tests-first dispatch unarmed', () => {
  const dir = makeDir()
  try {
    dispatch(dir, 'test-author')
    assert.equal(isArmed(dir), false)
    dispatch(dir, 'doc-updater')
    assert.equal(isArmed(dir), true)
  } finally {
    cleanup(dir)
  }
})

test('the real pipeline.json gives test-author the tests-first role, which is not an arming role', () => {
  const pipeline = JSON.parse(readFileSync(path.join(HOOKS_DIR, '..', 'pipeline.json'), 'utf8'))
  assert.equal(
    pipeline.agents['test-author']?.role,
    'tests-first',
    'pipeline.json agents.test-author with role tests-first is missing',
  )
  const dir = makeDir()
  try {
    writeFileSync(path.join(dir, '.claude', 'pipeline.json'), JSON.stringify(pipeline), 'utf8')
    assert.equal(dispatch(dir, 'test-author').status, 0)
    assert.equal(isArmed(dir), false)
  } finally {
    cleanup(dir)
  }
})

// GROUP: review-gate-no-unlock, review-gate-plan-critic-arms
test('clears the lock when plan-critic is dispatched after a round', () => {
  const dir = makeDir()
  try {
    dispatch(dir, 'doc-updater')
    assert.equal(dispatch(dir, 'plan-critic').status, 0)
    assert.equal(prodEdit(dir).status, 0)
  } finally {
    cleanup(dir)
  }
})

// GROUP: review-gate-no-arm
test('sets the lock again when the next round dispatches a reviewer', () => {
  const dir = makeDir()
  try {
    dispatch(dir, 'doc-updater')
    dispatch(dir, 'plan-critic')
    dispatch(dir, 'doc-updater')
    assert.equal(prodEdit(dir).status, 2)
  } finally {
    cleanup(dir)
  }
})

// GROUP: review-gate-arms-any-role
test('leaves the state unchanged when a non-gate agent is dispatched', () => {
  const dir = makeDir()
  try {
    assert.equal(dispatch(dir, 'Explore').status, 0)
    assert.equal(dispatch(dir).status, 0)
    assert.equal(isArmed(dir), false)
  } finally {
    cleanup(dir)
  }
})

// GROUP: review-gate-plan-critic-arms
test('writes no state when plan-critic is dispatched before any round', () => {
  const dir = makeDir()
  try {
    assert.equal(dispatch(dir, 'plan-critic').status, 0)
    assert.equal(isArmed(dir), false)
  } finally {
    cleanup(dir)
  }
})

// GROUP: review-gate-outside-repo-blocked
test('allows a production file outside the repo root when the gate is armed', () => {
  const dir = makeDir()
  try {
    arm(dir)
    assert.equal(runHook(payload('/src/app.ts'), dir).status, 0)
  } finally {
    cleanup(dir)
  }
})

// --- Armed — allowlisted paths pass through ---

test('allows a .test. file edit even when the gate is armed', () => {
  const dir = makeDir()
  try {
    arm(dir)
    assert.equal(runHook(payload(path.join(dir, 'src', 'app.test.ts')), dir).status, 0)
  } finally {
    cleanup(dir)
  }
})

test('allows a /.claude/rules/ path edit even when the gate is armed', () => {
  const dir = makeDir()
  try {
    arm(dir)
    assert.equal(
      runHook(payload(path.join(dir, '.claude', 'rules', 'code-style.md')), dir).status,
      0,
    )
  } finally {
    cleanup(dir)
  }
})

test('allows a /docs/ path edit even when the gate is armed', () => {
  const dir = makeDir()
  try {
    arm(dir)
    assert.equal(runHook(payload(path.join(dir, 'docs', 'diagram.svg')), dir).status, 0)
  } finally {
    cleanup(dir)
  }
})

test('allows a spec.ts edit under apps/web/e2e/ even when the gate is armed', () => {
  const dir = makeDir()
  try {
    arm(dir)
    const r = runHook(payload(path.join(dir, 'apps', 'web', 'e2e', 'admin-students.spec.ts')), dir)
    assert.equal(r.status, 0)
  } finally {
    cleanup(dir)
  }
})

test('blocks a production target reached through an exempt directory via ..', () => {
  const dir = makeDir()
  try {
    arm(dir)
    const r = runHook(payload(`${dir}/apps/web/e2e/../app/app/quiz/actions/submit.ts`), dir)
    assert.equal(r.status, 2)
  } finally {
    cleanup(dir)
  }
})

test('blocks a production file whose path contains apps/web/e2e/ below another directory', () => {
  const dir = makeDir()
  try {
    arm(dir)
    const r = runHook(payload(path.join(dir, 'vendor', 'apps', 'web', 'e2e', 'x.ts')), dir)
    assert.equal(r.status, 2)
  } finally {
    cleanup(dir)
  }
})

// GROUP: review-gate-worktrees-exempt
test('allows a docs edit inside a .claude/worktrees/ checkout when the gate is armed', () => {
  const dir = makeDir()
  try {
    arm(dir)
    const wt = path.join(dir, '.claude', 'worktrees', 'wt')
    mkdirSync(wt, { recursive: true })
    assert.equal(runHook(payload(path.join(wt, 'docs', 'x.ts')), dir).status, 0)
  } finally {
    cleanup(dir)
  }
})

test('allows an .md file edit even when the gate is armed', () => {
  const dir = makeDir()
  try {
    arm(dir)
    assert.equal(runHook(payload(path.join(dir, 'CONTRIBUTING.md')), dir).status, 0)
  } finally {
    cleanup(dir)
  }
})

// --- Fail-open paths ---

test('fails open on unparseable stdin (exit 0)', () => {
  const dir = makeDir()
  try {
    arm(dir)
    assert.equal(runHook('not-json', dir).status, 0)
  } finally {
    cleanup(dir)
  }
})

test('fails open on empty stdin (exit 0)', () => {
  const dir = makeDir()
  try {
    arm(dir)
    assert.equal(runHook('', dir).status, 0)
  } finally {
    cleanup(dir)
  }
})

// --- Worktrees and exempt files ---

// GROUP: review-gate-always-passes
test('blocks a production edit in any worktree under .claude/worktrees while locked', () => {
  const dir = makeDir()
  try {
    arm(dir)
    for (const name of ['agent-x', 'human']) {
      const wt = path.join(dir, '.claude', 'worktrees', name)
      mkdirSync(wt, { recursive: true })
      assert.equal(runHook(payload(path.join(wt, 'src', 'a.ts')), dir).status, 2)
    }
  } finally {
    cleanup(dir)
  }
})

// GROUP: review-gate-always-passes
test('allows a root .claude/md-allowlist.json edit but blocks a nested one while armed', () => {
  const dir = makeDir()
  try {
    arm(dir)
    assert.equal(runHook(payload(path.join(dir, '.claude', 'md-allowlist.json')), dir).status, 0)
    assert.equal(
      runHook(payload(path.join(dir, 'vendor', '.claude', 'md-allowlist.json')), dir).status,
      2,
    )
  } finally {
    cleanup(dir)
  }
})

// GROUP: review-gate-root-from-dirname, review-gate-always-passes
test('blocks an armed edit when the hook runs from an agent worktree copy', () => {
  const dir = makeRepo()
  try {
    mkdirSync(path.join(dir, '.claude', 'hooks'))
    copyFileSync(HOOK, path.join(dir, '.claude', 'hooks', 'review-gate.js'))
    copyFileSync(
      path.join(HOOKS_DIR, 'review-gate-exempt.js'),
      path.join(dir, '.claude', 'hooks', 'review-gate-exempt.js'),
    )
    gitIn(
      dir,
      'add',
      '.claude/pipeline.json',
      '.claude/hooks/review-gate.js',
      '.claude/hooks/review-gate-exempt.js',
    )
    gitIn(dir, 'commit', '-q', '-m', 'hook')
    arm(dir)
    const wt = addWorktree(dir, 'agent-x', 'worktree-agent-x')
    const env = { ...process.env }
    delete env.REVIEW_GATE_ROOT
    const copy = path.join(wt, '.claude', 'hooks', 'review-gate.js')
    const input = payload(path.join(wt, 'src', 'a.ts'))
    const r = runNode('review-gate.js', [copy], { input, cwd: dir, timeout: TIMEOUT_MS, env })
    assert.equal(r.status, 2)
    assert.match(r.stderr, /production edit after a review round/)
  } finally {
    cleanup(dir)
  }
})

// GROUP: review-gate-agent-error-silent
test('logs a failed lock update and leaves the lock unset when pipeline.json is unreadable', () => {
  const dir = makeDir()
  try {
    writeFileSync(path.join(dir, '.claude', 'pipeline.json'), '{', 'utf8')
    const r = dispatch(dir, 'doc-updater')
    assert.equal(r.status, 0)
    assert.match(r.stderr, /state update failed/)
    assert.equal(isArmed(dir), false)
  } finally {
    cleanup(dir)
  }
})

// GROUP: root-fallback-restored
test('refuses to arm and writes no lock when git cannot resolve the root', () => {
  const dir = makeDir()
  try {
    const input = JSON.stringify({
      tool_name: 'Agent',
      tool_input: { subagent_type: 'doc-updater' },
    })
    const r = runUnresolvable(dir, input)
    assert.equal(r.status, 2)
    assert.match(r.stderr, /cannot resolve the lock root/)
    assert.equal(isArmed(dir), false)
  } finally {
    cleanup(dir)
  }
})

// GROUP: root-fallback-restored, edit-failure-allows, nonexempt-refusal-allows
test('blocks an Edit of a non-exempt path when git cannot resolve the root', () => {
  const dir = makeDir()
  try {
    const r = runUnresolvable(dir, payload(path.join(dir, 'apps', 'web', 'lib', 'foo.ts')))
    assert.equal(r.status, 2)
    assert.match(r.stderr, /cannot resolve the lock root/)
    assert.match(r.stderr, /refusing/)
  } finally {
    cleanup(dir)
  }
})

// GROUP: root-fallback-restored
test('keeps the lock when plan-critic is dispatched and git cannot resolve the root', () => {
  const dir = makeDir()
  try {
    arm(dir)
    const input = JSON.stringify({
      tool_name: 'Agent',
      tool_input: { subagent_type: 'plan-critic' },
    })
    const r = runUnresolvable(dir, input)
    assert.equal(r.status, 2)
    assert.match(r.stderr, /cannot resolve the lock root/)
    assert.equal(isArmed(dir), true)
  } finally {
    cleanup(dir)
  }
})

// GROUP: git-timeout-dropped
test('fails closed within the bound when git hangs', () => {
  const dir = makeDir()
  try {
    const input = JSON.stringify({
      tool_name: 'Agent',
      tool_input: { subagent_type: 'doc-updater' },
    })
    const r = runUnresolvable(dir, input, { gitShim: 'exec sleep 60', timeout: 20_000 })
    assert.equal(r.status, 2)
    assert.match(r.stderr, /cannot resolve the lock root/)
    assert.equal(isArmed(dir), false)
  } finally {
    cleanup(dir)
  }
})

// GROUP: empty-gitdir-accepted
test('refuses to arm and writes no lock when git prints no common dir', () => {
  const dir = makeDir()
  try {
    const input = JSON.stringify({
      tool_name: 'Agent',
      tool_input: { subagent_type: 'doc-updater' },
    })
    const r = runUnresolvable(dir, input, { gitShim: 'exit 0' })
    assert.equal(r.status, 2)
    assert.equal(isArmed(dir), false)
  } finally {
    cleanup(dir)
  }
})

// GROUP: empty-gitdir-accepted, nonexempt-refusal-allows
test('blocks an in-project non-exempt Edit when git prints no common dir', () => {
  const dir = makeDir()
  try {
    const r = runUnresolvable(dir, payload(path.join(dir, 'apps', 'web', 'lib', 'foo.ts')), {
      gitShim: 'exit 0',
    })
    assert.equal(r.status, 2)
  } finally {
    cleanup(dir)
  }
})

// GROUP: outside-project-refused
test('allows an Edit outside the hook checkout when git cannot resolve the root', () => {
  const dir = makeDir()
  try {
    const r = runUnresolvable(dir, payload(path.join(tmpdir(), 'review-gate-outside-x.txt')))
    assert.equal(r.status, 0)
  } finally {
    cleanup(dir)
  }
})

// GROUP: exempt-refused-on-failure
test('allows a lock-exempt in-project Edit when git cannot resolve the root', () => {
  const dir = makeDir()
  try {
    const r = runUnresolvable(dir, payload(path.join(dir, 'docs', 'x.md')))
    assert.equal(r.status, 0)
  } finally {
    cleanup(dir)
  }
})

// GROUP: worktree-prefix-kept, nonexempt-refusal-allows
test('blocks a guarded worktree Edit when git cannot resolve the root', () => {
  const dir = makeDir()
  try {
    const target = path.join(
      dir,
      '.claude',
      'worktrees',
      'x',
      '.claude',
      'agents',
      'security-auditor.md',
    )
    const r = runUnresolvable(dir, payload(target))
    assert.equal(r.status, 2)
  } finally {
    cleanup(dir)
  }
})

// GROUP: worktree-prefix-kept
test('allows a lock-exempt worktree Edit when git cannot resolve the root', () => {
  const dir = makeDir()
  try {
    const target = path.join(dir, '.claude', 'worktrees', 'x', 'apps', 'web', 'e2e', 'foo.spec.ts')
    const r = runUnresolvable(dir, payload(target))
    assert.equal(r.status, 0)
  } finally {
    cleanup(dir)
  }
})

// GROUP: root-fallback-restored, edit-failure-allows, missing-path-allowed
test('blocks an Edit with no file_path when git cannot resolve the root', () => {
  const dir = makeDir()
  try {
    const r = runUnresolvable(dir, JSON.stringify({ tool_name: 'Edit', tool_input: {} }))
    assert.equal(r.status, 2)
  } finally {
    cleanup(dir)
  }
})

// GROUP: exempt-module-missing-allows
test('blocks an in-project Edit when git cannot resolve the root and the exempt-path module is missing', () => {
  const dir = makeDir()
  try {
    const r = runUnresolvable(dir, payload(path.join(dir, 'docs', 'x.md')), { exempt: false })
    assert.equal(r.status, 2)
    assert.match(r.stderr, /cannot resolve the lock root/)
  } finally {
    cleanup(dir)
  }
})

// --- Notebook payloads ---

// GROUP: review-gate-ignores-notebook-path, review-gate-always-passes
test('blocks a NotebookEdit of a production path while the gate is armed', () => {
  const dir = makeDir()
  try {
    arm(dir)
    const r = runHook(notebookPayload(path.join(dir, 'apps', 'web', 'lib', 'foo.ipynb')), dir)
    assert.equal(r.status, 2)
    // The REASON, not just /BLOCKED/: the unknown-path-field block also exits 2 with BLOCKED, so a
    // looser pattern passes even when notebook_path is never read.
    assert.match(r.stderr, /production edit after a review round/)
  } finally {
    cleanup(dir)
  }
})

// --- Enforcement files are protected while armed ---

for (const rel of [
  '.claude/hooks/review-gate.js',
  '.claude/hooks/review-gate-exempt.js',
  '.claude/settings.json',
  '.claude/pipeline.json',
  '.claude/hooks/gate-briefs.json',
]) {
  // GROUP: review-gate-always-passes
  test(`blocks an armed edit of the enforcement file ${rel}`, () => {
    const dir = makeDir()
    try {
      arm(dir)
      assert.equal(runHook(payload(path.join(dir, rel)), dir).status, 2)
    } finally {
      cleanup(dir)
    }
  })
}

for (const rel of [
  '.claude/rules/code-style.md',
  '.claude/skills/review-gate/x.txt',
  '.claude/commands/fullpush.txt',
  '.claude/agents/x.txt',
  '.claude/hooks/review-gate.test.mjs',
  '.claude/hooks/review-gate.testkit.mjs',
  '.claude/hooks/review-gate.mutations.json',
]) {
  test(`allows an armed edit of the exempt path ${rel}`, () => {
    const dir = makeDir()
    try {
      arm(dir)
      assert.equal(runHook(payload(path.join(dir, rel)), dir).status, 0)
    } finally {
      cleanup(dir)
    }
  })
}

// F1c. A write tool whose path key this hook does not know must not be waved through.
// GROUP: review-gate-always-passes, review-gate-empty-path-allowed
test('blocks a write carrying no recognised path field while the gate is armed', () => {
  const dir = makeDir()
  try {
    arm(dir)
    const r = runHook(JSON.stringify({ tool_name: 'Edit', tool_input: {} }), dir)
    assert.equal(r.status, 2)
    assert.match(r.stderr, /no recognised path field/)
  } finally {
    cleanup(dir)
  }
})

// GROUP: review-gate-always-passes, review-gate-empty-path-allowed, review-gate-nonstring-path-allowed
test('blocks a write whose path field is a non-string while the gate is armed', () => {
  const dir = makeDir()
  try {
    arm(dir)
    const r = runHook(
      JSON.stringify({
        tool_name: 'Edit',
        tool_input: { file_path: [path.join(dir, 'apps/web/x.ts')] },
      }),
      dir,
    )
    assert.equal(r.status, 2)
    assert.match(r.stderr, /no recognised path field/)
  } finally {
    cleanup(dir)
  }
})

// --- `.test.` exemption matches the in-checkout basename only ---

// GROUP: review-gate-always-passes
test('blocks a production edit under a checkout directory whose own name contains .test.', () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'review-gate.test.')))
  try {
    mkdirSync(path.join(dir, '.claude'))
    writeFileSync(
      path.join(dir, '.claude', 'pipeline.json'),
      JSON.stringify({ agents: { 'plan-critic': { role: 'pre-execution' } } }),
    )
    arm(dir)
    assert.equal(runHook(payload(path.join(dir, 'apps', 'web', 'lib', 'foo.ts')), dir).status, 2)
  } finally {
    cleanup(dir)
  }
})

// GROUP: review-gate-always-passes
test('blocks a production file inside a directory named like a test file (src/foo.test.d/prod.ts)', () => {
  const dir = makeDir()
  try {
    arm(dir)
    assert.equal(runHook(payload(path.join(dir, 'src', 'foo.test.d', 'prod.ts')), dir).status, 2)
  } finally {
    cleanup(dir)
  }
})

// --- .testkit.mjs and .mutations.json exemptions are scoped to the checkout's .claude/hooks ---

for (const rel of [
  'packages/db/src/x.testkit.mjs',
  'apps/web/lib/x.mutations.json',
  '.claude/x.testkit.mjs',
  '.claude/hooks-extra/x.testkit.mjs',
]) {
  // GROUP: review-gate-always-passes
  test(`blocks an armed edit of ${rel}, outside any .claude/hooks directory`, () => {
    const dir = makeDir()
    try {
      arm(dir)
      const r = runHook(payload(path.join(dir, rel)), dir)
      assert.equal(r.status, 2)
      // The specific reason, not /BLOCKED/: the empty-path branch also prints BLOCKED, so the
      // looser pattern would pass on either mechanism and pin neither.
      assert.match(r.stderr, /production edit after a review round/)
    } finally {
      cleanup(dir)
    }
  })
}

// GROUP: review-gate-worktrees-exempt
test('allows an armed edit of a .testkit.mjs or .mutations.json under a worktree own .claude/hooks', () => {
  const dir = makeDir()
  try {
    arm(dir)
    const wt = path.join(dir, '.claude', 'worktrees', 'agent-x')
    mkdirSync(wt, { recursive: true })
    for (const rel of [
      '.claude/hooks/x.testkit.mjs',
      '.claude/hooks/x.mutations.json',
      '.claude/hooks/sub/y.testkit.mjs',
    ]) {
      assert.equal(runHook(payload(path.join(wt, rel)), dir).status, 0, rel)
    }
  } finally {
    cleanup(dir)
  }
})

// GROUP: review-gate-always-passes
test('blocks an armed .testkit.mjs edit outside .claude/hooks inside a worktree', () => {
  const dir = makeDir()
  try {
    arm(dir)
    const wt = path.join(dir, '.claude', 'worktrees', 'agent-x')
    mkdirSync(wt, { recursive: true })
    assert.equal(runHook(payload(path.join(wt, 'packages', 'db', 'x.testkit.mjs')), dir).status, 2)
  } finally {
    cleanup(dir)
  }
})

// --- Shared exempt-path module (#1824) ---

// GROUP: review-gate-exempt-load-fail-open, review-gate-always-passes
test('blocks (exit 2, not 1) an armed edit when the sibling review-gate-exempt.js is missing', () => {
  const dir = makeDir()
  try {
    mkdirSync(path.join(dir, '.claude', 'hooks'))
    const copy = path.join(dir, '.claude', 'hooks', 'review-gate.js')
    copyFileSync(HOOK, copy)
    arm(dir)
    const env = { ...process.env, REVIEW_GATE_ROOT: dir }
    const input = payload(path.join(dir, 'docs', 'x.md'))
    const r = runNode('review-gate.js', [copy], { input, cwd: dir, timeout: TIMEOUT_MS, env })
    assert.equal(r.status, 2)
    assert.match(r.stderr, /exempt-path module unreadable/)
  } finally {
    cleanup(dir)
  }
})

// --- #2006: the lock records the branch that armed it ---
const BRANCH = 'fix/a.b_c-1'

// GROUP: review-gate-branch-not-recorded
test('records the brief branch and the dispatch time for every arming brief template', () => {
  const types = armingTemplateTypes()
  assert.ok(types.length >= 3, `arming templates: ${types.join(',')}`)
  for (const type of types) {
    const dir = makeDir()
    try {
      useRealPipeline(dir)
      const before = Date.now()
      assert.equal(dispatch(dir, type, briefFor(type, BRANCH)).status, 0)
      const entries = lockEntries(dir)
      assert.equal(entries.length, 1, type)
      assert.equal(entries[0].branch, BRANCH, type)
      assert.ok(entries[0].ms >= before && entries[0].ms <= Date.now(), type)
    } finally {
      cleanup(dir)
    }
  }
})

test('adds a line for a second branch and keeps the first branch line', () => {
  const dir = makeDir()
  try {
    dispatch(dir, 'doc-updater', briefFor('doc-updater', 'fix/one'))
    dispatch(dir, 'doc-updater', briefFor('doc-updater', 'fix/two'))
    const branches = lockEntries(dir).map((e) => e.branch)
    assert.ok(branches.includes('fix/one'))
    assert.ok(branches.includes('fix/two'))
  } finally {
    cleanup(dir)
  }
})

test('refreshes the recorded time of a branch armed again and keeps other branches', () => {
  const dir = makeDir()
  try {
    arm(dir, ['fix/one', 1], ['fix/two', 2])
    const before = Date.now()
    dispatch(dir, 'doc-updater', briefFor('doc-updater', 'fix/one'))
    const entries = lockEntries(dir)
    const newest = Math.max(...entries.filter((e) => e.branch === 'fix/one').map((e) => e.ms))
    assert.ok(newest >= before, `newest fix/one time ${newest}`)
    assert.deepEqual(
      entries.filter((e) => e.branch === 'fix/two'),
      [{ branch: 'fix/two', ms: 2 }],
    )
  } finally {
    cleanup(dir)
  }
})

test('records ? and still locks when the brief names no branch', () => {
  const dir = makeDir()
  try {
    assert.equal(dispatch(dir, 'doc-updater', 'review everything please').status, 0)
    const entries = lockEntries(dir)
    assert.equal(entries.length, 1)
    assert.equal(entries[0].branch, '?')
    assert.ok(entries[0].ms > 0)
    assert.equal(prodEdit(dir).status, 2)
  } finally {
    cleanup(dir)
  }
})

test('records ? and still locks when the dispatch carries no prompt', () => {
  const dir = makeDir()
  try {
    dispatch(dir, 'doc-updater')
    assert.deepEqual(
      lockEntries(dir).map((e) => e.branch),
      ['?'],
    )
    assert.equal(prodEdit(dir).status, 2)
  } finally {
    cleanup(dir)
  }
})

test('blocks a production edit on any branch while another branch armed the lock', () => {
  const dir = makeDir()
  try {
    dispatch(dir, 'doc-updater', briefFor('doc-updater', 'fix/other'))
    assert.equal(prodEdit(dir).status, 2)
  } finally {
    cleanup(dir)
  }
})

test('removes every branch line when plan-critic is dispatched', () => {
  const dir = makeDir()
  try {
    dispatch(dir, 'doc-updater', briefFor('doc-updater', 'fix/one'))
    dispatch(dir, 'doc-updater', briefFor('doc-updater', 'fix/two'))
    assert.equal(lockEntries(dir).length >= 2, true)
    assert.equal(dispatch(dir, 'plan-critic').status, 0)
    assert.equal(isArmed(dir), false)
    assert.equal(prodEdit(dir).status, 0)
  } finally {
    cleanup(dir)
  }
})

test('writes the brief branch to the main checkout lock when a worktree copy of the hook handles the dispatch', () => {
  const dir = makeRepo()
  try {
    mkdirSync(path.join(dir, '.claude', 'hooks'))
    copyFileSync(HOOK, path.join(dir, '.claude', 'hooks', 'review-gate.js'))
    copyFileSync(
      path.join(HOOKS_DIR, 'review-gate-exempt.js'),
      path.join(dir, '.claude', 'hooks', 'review-gate-exempt.js'),
    )
    gitIn(
      dir,
      'add',
      '.claude/pipeline.json',
      '.claude/hooks/review-gate.js',
      '.claude/hooks/review-gate-exempt.js',
    )
    gitIn(dir, 'commit', '-q', '-m', 'hook')
    const wt = addWorktree(dir, 'agent-y', 'worktree-agent-y')
    const env = { ...process.env }
    delete env.REVIEW_GATE_ROOT
    const copy = path.join(wt, '.claude', 'hooks', 'review-gate.js')
    const input = JSON.stringify({
      tool_name: 'Agent',
      tool_input: {
        subagent_type: 'doc-updater',
        prompt: briefFor('doc-updater', 'fix/from-brief'),
      },
    })
    const r = runNode('review-gate.js', [copy], { input, cwd: wt, timeout: TIMEOUT_MS, env })
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(
      lockEntries(dir).map((e) => e.branch),
      ['fix/from-brief'],
    )
    assert.equal(existsSync(path.join(wt, '.claude', 'review-gate.lock')), false)
  } finally {
    cleanup(dir)
  }
})
