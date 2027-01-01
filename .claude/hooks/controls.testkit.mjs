// Fixture helpers for controls.repo.test.mjs. Builds a minimal synthetic root registering ONE
// guard, wired consistently across lefthook.yml / ci.yml / .claude/settings.json / pipeline.json
// `guards`, so controls.test.mjs's part (a) — the wired-set closure check — passes independently
// of the per-suite red/green coverage check under test.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runNode } from './spawn.testkit.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'controls.test.mjs')

const GUARD_PATH = '.claude/hooks/fake-guard.mjs'
const SUITE_PATH = '.claude/hooks/fake-guard.test.mjs'

/** Registers exactly the one guard the fixture wires — closes part (a) trivially. */
const PIPELINE_JSON = JSON.stringify({
  guards: { [GUARD_PATH]: { suites: [SUITE_PATH] } },
})

/** Wires `fake-guard.mjs` into a `run:` line so `fromLefthook` discovers it. */
const LEFTHOOK_YML = `pre-commit:\n  commands:\n    fake-guard:\n      run: node ${GUARD_PATH}\n`

/** No `node .claude/...` gate step — `fromCi` contributes nothing for this fixture. */
const CI_YML = 'jobs:\n  lint:\n    steps:\n      - run: echo noop\n'

/** No PreToolUse hooks — `fromSettings` contributes nothing for this fixture. */
const SETTINGS_JSON = JSON.stringify({ hooks: { PreToolUse: [], Stop: [] } })

const RED_ONLY_SUITE = [
  "import test from 'node:test'",
  '// CONTROL: red',
  "test('blocks a violation', () => {})",
  '',
].join('\n')

const RED_AND_GREEN_SUITE = [
  "import test, { it } from 'node:test'",
  '// CONTROL: red',
  "test('blocks a violation', () => {})",
  '// CONTROL: green',
  '// a comment and a blank line may stand between a marker and its test',
  '',
  "it('passes a clean input', () => {})",
  '',
].join('\n')

const GREEN_ONLY_SUITE = [
  "import test from 'node:test'",
  '// CONTROL: green',
  "test('passes a clean input', () => {})",
  '',
].join('\n')

/** Create a throwaway dir, call fn, remove it however fn exits. */
export function withFixture(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'controls-'))
  try {
    const write = (rel, body) => {
      mkdirSync(join(dir, dirname(rel)), { recursive: true })
      writeFileSync(join(dir, rel), body)
    }
    return fn({ dir, write })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function writeCommonFiles(write) {
  write('.claude/pipeline.json', PIPELINE_JSON)
  write('lefthook.yml', LEFTHOOK_YML)
  write('.github/workflows/ci.yml', CI_YML)
  write('.claude/settings.json', SETTINGS_JSON)
  write(GUARD_PATH, '// fake guard, never executed by controls.test.mjs\n')
}

/** A root registering `fake-guard` with a RED control only — controls.test.mjs must fail. */
export function withMissingGreenFixture(fn) {
  return withFixture(({ dir, write }) => {
    writeCommonFiles(write)
    write(SUITE_PATH, RED_ONLY_SUITE)
    return fn({ dir })
  })
}

/** A fully consistent root — controls.test.mjs must pass. */
export function withConsistentFixture(fn) {
  return withFixture(({ dir, write }) => {
    writeCommonFiles(write)
    write(SUITE_PATH, RED_AND_GREEN_SUITE)
    return fn({ dir })
  })
}

/** Run controls.test.mjs against a fixture root and return a gradable verdict. */
export function run({ dir }) {
  return runNode('controls', [SCRIPT, dir])
}

// ---------------------------------------------------------------------------------------------
// Discovery-form fixtures — `fake-guard` fully REGISTERED (pipeline.json + a consistent suite), wired through exactly ONE non-standard channel. Each asserts status
// 0: the guard must still be discovered as wired, or the wired-vs-registered closure check in
// part (a) fails it for a reason unrelated to the channel under test.

/** No `.claude/...` reference anywhere — every discovery channel contributes nothing. */
const NOOP_LEFTHOOK = 'pre-commit:\n  commands: {}\n'
const NOOP_CI = 'jobs:\n  lint:\n    steps:\n      - run: echo noop\n'
const NOOP_SETTINGS = JSON.stringify({ hooks: { PreToolUse: [], Stop: [] } })

/** Registers `fake-guard` with a fully consistent suite — closes part (b). Leaves
 * lefthook.yml / ci.yml / settings.json to the caller, so each discovery fixture wires exactly
 * one channel and every OTHER channel stays a no-op. */
function writeRegisteredGuard(write) {
  write('.claude/pipeline.json', PIPELINE_JSON)
  write(GUARD_PATH, '// fake guard, never executed by controls.test.mjs\n')
  write(SUITE_PATH, RED_AND_GREEN_SUITE)
}

/** Wired ONLY via a compact `- run: ...` list-item CI step (no separate `- name:` line). */
export function withCiListItemFixture(fn) {
  return withFixture(({ dir, write }) => {
    writeRegisteredGuard(write)
    write('lefthook.yml', NOOP_LEFTHOOK)
    write(
      '.github/workflows/ci.yml',
      `jobs:\n  lint:\n    steps:\n      - run: node ${GUARD_PATH}\n`,
    )
    write('.claude/settings.json', NOOP_SETTINGS)
    return fn({ dir })
  })
}

/** Wired ONLY via a `bash`-prefixed CI step (not `node`). */
export function withCiBashStepFixture(fn) {
  return withFixture(({ dir, write }) => {
    writeRegisteredGuard(write)
    write('lefthook.yml', NOOP_LEFTHOOK)
    write(
      '.github/workflows/ci.yml',
      `jobs:\n  lint:\n    steps:\n      - name: run guard\n        run: bash ${GUARD_PATH}\n`,
    )
    write('.claude/settings.json', NOOP_SETTINGS)
    return fn({ dir })
  })
}

/** Wired ONLY via a lefthook.yml `run: |` block-scalar CONTINUATION line — the path is not on
 * the `run:` line itself. */
export function withLefthookContinuationFixture(fn) {
  return withFixture(({ dir, write }) => {
    writeRegisteredGuard(write)
    write(
      'lefthook.yml',
      `pre-commit:\n  commands:\n    fake-guard:\n      run: |\n        echo pretend\n        node ${GUARD_PATH}\n`,
    )
    write('.github/workflows/ci.yml', NOOP_CI)
    write('.claude/settings.json', NOOP_SETTINGS)
    return fn({ dir })
  })
}

/** Wired ONLY via a SECOND, fixture-only workflow file, never `ci.yml`. */
export function withSecondWorkflowFixture(fn) {
  return withFixture(({ dir, write }) => {
    writeRegisteredGuard(write)
    write('lefthook.yml', NOOP_LEFTHOOK)
    write('.github/workflows/ci.yml', NOOP_CI)
    write(
      '.github/workflows/other.yml',
      `jobs:\n  other:\n    steps:\n      - name: run guard\n        run: node ${GUARD_PATH}\n`,
    )
    write('.claude/settings.json', NOOP_SETTINGS)
    return fn({ dir })
  })
}

/** Wired ONLY via a `.claude/settings.json` `Stop` hook event, never `PreToolUse`. */
export function withStopHookFixture(fn) {
  return withFixture(({ dir, write }) => {
    writeRegisteredGuard(write)
    write('lefthook.yml', NOOP_LEFTHOOK)
    write('.github/workflows/ci.yml', NOOP_CI)
    write(
      '.claude/settings.json',
      JSON.stringify({
        hooks: {
          PreToolUse: [],
          Stop: [{ hooks: [{ type: 'command', command: `node ${GUARD_PATH}` }] }],
        },
      }),
    )
    return fn({ dir })
  })
}

// ---------------------------------------------------------------------------------------------
// Control-form fixtures — `fake-guard` fully WIRED (lefthook + ci + settings all standard, so
// part (a) closes cleanly), with exactly one part (b) defect. Each asserts status 1.

/** The CONTROL: red test is written `test.skip(...)` — never runs. */
export function withSkippedControlFixture(fn) {
  return withFixture(({ dir, write }) => {
    writeCommonFiles(write)
    const suite = RED_AND_GREEN_SUITE.replace(
      "test('blocks a violation'",
      "test.skip('blocks a violation'",
    )
    write(SUITE_PATH, suite)
    return fn({ dir })
  })
}

/** Wired ONLY via a `node --test <path>` CI step — the path should NOT be discovered as a guard
 * wiring because `node --test` launches a test runner, not a guard directly. */
export function withNodeTestStepFixture(fn) {
  return withFixture(({ dir, write }) => {
    writeRegisteredGuard(write)
    write('lefthook.yml', NOOP_LEFTHOOK)
    write(
      '.github/workflows/ci.yml',
      `jobs:\n  test:\n    steps:\n      - run: node --test ${GUARD_PATH}\n`,
    )
    write('.claude/settings.json', NOOP_SETTINGS)
    return fn({ dir })
  })
}

/** The CONTROL: red test uses `test.todo(...)` — the second `skip|todo` form, never runs. */
export function withTodoControlFixture(fn) {
  return withFixture(({ dir, write }) => {
    writeCommonFiles(write)
    const suite = RED_AND_GREEN_SUITE.replace(
      "test('blocks a violation'",
      "test.todo('blocks a violation'",
    )
    write(SUITE_PATH, suite)
    return fn({ dir })
  })
}

/** A root wiring a `.cjs`-extension guard via lefthook.yml but never registering it in
 * pipeline.json — the unregistered-but-wired half of part (a)'s closure check. Proves
 * `CLAUDE_PATH_RE` actually discovers a `.cjs` path: under the pre-widening `.mjs|.js|.sh`-only
 * regex this path was invisible to `fromLefthook`, so `unregistered` stayed empty and the check
 * passed despite an unregistered guard sitting in the wiring. */
export function withUnregisteredCjsGuardFixture(fn) {
  return withFixture(({ dir, write }) => {
    write('.claude/pipeline.json', JSON.stringify({ guards: {} }))
    write(
      'lefthook.yml',
      'pre-commit:\n  commands:\n    fake-guard-cjs:\n      run: node .claude/hooks/fake-guard.cjs\n',
    )
    write('.github/workflows/ci.yml', NOOP_CI)
    write('.claude/settings.json', NOOP_SETTINGS)
    return fn({ dir })
  })
}

/** A root whose only `.claude/` path token is a hooks-folder `x.json` in a lefthook.yml `run:` line.
 * Without the trailing `\b` in `CLAUDE_PATH_RE` the token reads as a phantom `x.js` guard,
 * wired but unregistered. */
export function withJsonPathTokenFixture(fn) {
  return withFixture(({ dir, write }) => {
    write('.claude/pipeline.json', JSON.stringify({ guards: {} }))
    write(
      'lefthook.yml',
      'pre-commit:\n  commands:\n    fake-data:\n      run: node .claude/hooks/x.json\n',
    )
    write('.github/workflows/ci.yml', NOOP_CI)
    write('.claude/settings.json', NOOP_SETTINGS)
    return fn({ dir })
  })
}

/** The CONTROL: red test uses a `{ skip: … }` or `{ todo: … }` options object — it never runs. */
export function withSkipOptionsFixture(fn, options = '{ skip: true }') {
  return withFixture(({ dir, write }) => {
    writeCommonFiles(write)
    const suite = RED_AND_GREEN_SUITE.replace(
      "test('blocks a violation', () => {})",
      `test('blocks a violation', ${options}, () => {})`,
    )
    write(SUITE_PATH, suite)
    return fn({ dir })
  })
}

/** The red control is a call over several lines, with `{ skip: true }`. */
export function withMultiLineControlFixture(fn) {
  return withFixture(({ dir, write }) => {
    writeCommonFiles(write)
    const suite = RED_AND_GREEN_SUITE.replace(
      "test('blocks a violation', () => {})",
      "test(\n  'blocks a violation',\n  { skip: true },\n  () => {},\n)",
    )
    write(SUITE_PATH, suite)
    return fn({ dir })
  })
}

/** A root registering `fake-guard` with a GREEN control only — controls.test.mjs must fail. */
export function withMissingRedFixture(fn) {
  return withFixture(({ dir, write }) => {
    writeCommonFiles(write)
    write(SUITE_PATH, GREEN_ONLY_SUITE)
    return fn({ dir })
  })
}

/** Both real controls are present. One more marker stands above a helper call, not above a test. */
export function withDanglingMarkerFixture(fn) {
  return withFixture(({ dir, write }) => {
    writeCommonFiles(write)
    const dangling = [
      '// CONTROL: red',
      "expectBlocked('x')",
      "test('another case', () => {})",
      '',
    ].join('\n')
    write(SUITE_PATH, RED_AND_GREEN_SUITE + dangling)
    return fn({ dir })
  })
}
