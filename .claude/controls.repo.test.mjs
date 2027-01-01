// Run: node --test .claude/controls.repo.test.mjs
//
// Spawns controls.test.mjs against synthetic fixture roots — controls.test.mjs is itself a
// guard (it is registered in pipeline.json `guards`), so its own wiring/exit-code contract needs
// a spawned red and green control, as every other guard does.

import './hooks/git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  run,
  withCiBashStepFixture,
  withCiListItemFixture,
  withConsistentFixture,
  withDanglingMarkerFixture,
  withFixture,
  withJsonPathTokenFixture,
  withLefthookContinuationFixture,
  withMissingGreenFixture,
  withMissingRedFixture,
  withMultiLineControlFixture,
  withNodeTestStepFixture,
  withSecondWorkflowFixture,
  withSkipOptionsFixture,
  withSkippedControlFixture,
  withStopHookFixture,
  withTodoControlFixture,
  withUnregisteredCjsGuardFixture,
} from './hooks/controls.testkit.mjs'

// CONTROL: red
test('a guard registered with a red control but no green control blocks', () =>
  withMissingGreenFixture(({ dir }) => {
    const { status, stderr } = run({ dir })
    assert.equal(status, 1)
    assert.match(stderr, /no CONTROL: green test/)
  }))

// CONTROL: green
test('a tool registered with a red and a green control and no data file passes', () =>
  withConsistentFixture(({ dir }) => {
    const { status } = run({ dir })
    assert.equal(status, 0)
  }))

test('a guard wired in lefthook.yml but absent from the registry blocks', () =>
  withFixture(({ dir, write }) => {
    // The fixture's pipeline.json registers no guard while its lefthook.yml wires one.
    // claim-ok: describes the temp-root fixture written below, not this repository
    write('.claude/pipeline.json', JSON.stringify({ guards: {} }))
    write(
      'lefthook.yml',
      'pre-commit:\n  commands:\n    fake-guard:\n      run: node .claude/hooks/fake-guard.mjs\n',
    )
    write('.github/workflows/ci.yml', 'jobs:\n  lint:\n    steps:\n      - run: echo noop\n')
    write('.claude/settings.json', JSON.stringify({ hooks: { PreToolUse: [], Stop: [] } }))
    const { status, stderr } = run({ dir })
    assert.equal(status, 1)
    assert.match(stderr, /wired but not registered/)
  }))

test('a suite path the registry names but that does not exist on disk blocks', () =>
  withFixture(({ dir, write }) => {
    write(
      '.claude/pipeline.json',
      JSON.stringify({
        guards: {
          '.claude/hooks/fake-guard.mjs': {
            suites: ['.claude/hooks/fake-guard.test.mjs'],
          },
        },
      }),
    )
    write(
      'lefthook.yml',
      'pre-commit:\n  commands:\n    fake-guard:\n      run: node .claude/hooks/fake-guard.mjs\n',
    )
    write('.github/workflows/ci.yml', 'jobs:\n  lint:\n    steps:\n      - run: echo noop\n')
    write('.claude/settings.json', JSON.stringify({ hooks: { PreToolUse: [], Stop: [] } }))
    write('.claude/hooks/fake-guard.mjs', '// fake guard\n')
    // Deliberately no fake-guard.test.mjs written.
    const { status, stderr } = run({ dir })
    assert.equal(status, 1)
    assert.match(stderr, /suite \.claude\/hooks\/fake-guard\.test\.mjs does not exist/)
  }))

test('a guard wired only via a compact `- run:` list-item CI step is still discovered', () =>
  withCiListItemFixture(({ dir }) => {
    const { status } = run({ dir })
    assert.equal(status, 0)
  }))

// MUTATION: drop any run step whose first line does not literally start with `node`
test('a guard wired only via a `bash`-prefixed CI step is still discovered', () =>
  withCiBashStepFixture(({ dir }) => {
    const { status } = run({ dir })
    assert.equal(status, 0)
  }))

// MUTATION: revert lefthook scanning to only lines starting with `run:`
test('a guard wired only via a lefthook.yml block-continuation line is still discovered', () =>
  withLefthookContinuationFixture(({ dir }) => {
    const { status } = run({ dir })
    assert.equal(status, 0)
  }))

// MUTATION: scan only .github/workflows/ci.yml instead of every workflow file
test('a guard wired only via a second, non-ci.yml workflow file is still discovered', () =>
  withSecondWorkflowFixture(({ dir }) => {
    const { status } = run({ dir })
    assert.equal(status, 0)
  }))

// MUTATION: scan only the PreToolUse hook event in .claude/settings.json
test('a guard wired only via a Stop hook event is still discovered', () =>
  withStopHookFixture(({ dir }) => {
    const { status } = run({ dir })
    assert.equal(status, 0)
  }))

// MUTATION: drop the trailing `\b` from CLAUDE_PATH_RE so the fixture's `x.json` hook token reads as a phantom `x.js` guard
test('a `.json` path token in lefthook.yml is not read as a phantom `.js` guard', () =>
  withJsonPathTokenFixture(({ dir }) => {
    const { status } = run({ dir })
    assert.equal(status, 0)
  }))

// MUTATION: drop the .skip/.todo check on a CONTROL test
test('a `.skip`-ed CONTROL test blocks — a control must run', () =>
  withSkippedControlFixture(({ dir }) => {
    const { status, stderr } = run({ dir })
    assert.equal(status, 1)
    assert.match(stderr, /is \.skip\/\.todo — never runs/)
  }))

// MUTATION: drop the `node --test` early-return in addBlockPaths
test('a `node --test <path>` CI step does not wire the path as a guard', () =>
  withNodeTestStepFixture(({ dir }) => {
    const { status, stderr } = run({ dir })
    assert.equal(status, 1)
    assert.match(stderr, /not found wired anywhere/)
  }))

// MUTATION: drop the isSkippedLine call entirely
test('a `.todo`-ed CONTROL test blocks — a control must run', () =>
  withTodoControlFixture(({ dir }) => {
    const { status, stderr } = run({ dir })
    assert.equal(status, 1)
    assert.match(stderr, /is \.skip\/\.todo — never runs/)
  }))

// MUTATION: drop only the options-form skip/todo branch in isSkippedLine
test('a `{ skip: … }`-options CONTROL test blocks — a control must run', () =>
  withSkipOptionsFixture(({ dir }) => {
    const { status, stderr } = run({ dir })
    assert.equal(status, 1)
    assert.match(stderr, /is \.skip\/\.todo — never runs/)
  }))

// MUTATION: match only `skip:` in the options object, not `todo:`
test('a `{ todo: … }`-options CONTROL test blocks — a control must run', () =>
  withSkipOptionsFixture(({ dir }) => {
    const { status, stderr } = run({ dir })
    assert.equal(status, 1)
    assert.match(stderr, /is \.skip\/\.todo — never runs/)
  }, "{ todo: 'later' }"))

test('a CONTROL test with `skip` after another option blocks', () =>
  withSkipOptionsFixture(({ dir }) => {
    const { status, stderr } = run({ dir })
    assert.equal(status, 1)
    assert.match(stderr, /is \.skip\/\.todo — never runs/)
  }, '{ timeout: 5, skip: true }'))

test('a CONTROL test written over several lines blocks', () =>
  withMultiLineControlFixture(({ dir }) => {
    const { status, stderr } = run({ dir })
    assert.equal(status, 1)
    assert.match(stderr, /is \.skip\/\.todo — never runs/)
  }))

// MUTATION: narrow CLAUDE_PATH_RE's extension set back to mjs|js|sh (drop cjs/ts/py)
test('a guard wired only as a `.cjs` path is discovered as wired but unregistered', () =>
  withUnregisteredCjsGuardFixture(({ dir }) => {
    const { status, stderr } = run({ dir })
    assert.equal(status, 1)
    assert.match(stderr, /wired but not registered/)
  }))

// MUTATION: drop the "no CONTROL: red test" problem
test('a guard registered with a green control but no red control blocks', () =>
  withMissingRedFixture(({ dir }) => {
    const { status, stderr } = run({ dir })
    assert.equal(status, 1)
    assert.match(stderr, /no CONTROL: red test/)
  }))

// MUTATION: bind a marker to the next test however many code lines stand between them
test('a CONTROL marker with no test after it blocks', () =>
  withDanglingMarkerFixture(({ dir }) => {
    const { status, stderr } = run({ dir })
    assert.equal(status, 1)
    assert.match(stderr, /CONTROL: red/)
  }))
