#!/usr/bin/env node
// Asserts .claude/pipeline.json's `guards` registry against the repo it describes.
//
// Every guard wired into lefthook.yml, any .github/workflows/*.yml, or any .claude/settings.json
// hook event must carry a spawned RED and GREEN control (code-style/guard-tests.md). This script:
//   (a) derives the wired guard set and checks it against the registry keys, both directions;
//   (b) for each non-exempt entry, checks its `suites` carry >=1 CONTROL: red and
//       >=1 CONTROL: green test, each one in the shape `CONTROL_RE` accepts.
//
// Run:  node .claude/controls.test.mjs [root]
//
// NOT `node --test`: this asserts a property of a real checkout, not independent pure-function
// cases.

import './hooks/git-env.testkit.mjs'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { forEachRunStep } from './hooks/ci-run-steps.mjs'

const ROOT = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..')

let passed = 0
let failed = 0
const pass = (m) => {
  console.log(`PASS: ${m}`)
  passed++
}
const fail = (m) => {
  console.error(`FAIL: ${m}`)
  failed++
}

const spec = JSON.parse(readFileSync(join(ROOT, '.claude/pipeline.json'), 'utf8'))
const guards = spec.guards ?? {}
// `_` is a documentation key, never a guard path.
const registeredPaths = Object.keys(guards).filter((k) => k !== '_')

// ---------------------------------------------------------------- (a) derive the wired set

/** Any `.claude/...` path ending in .mjs, .cjs, .js, .ts, .sh or .py, found anywhere in a matched string. */
const CLAUDE_PATH_RE = /\.claude\/[\w./-]+\.(?:mjs|cjs|js|ts|sh|py)\b/g

/**
 * A `.test.sh`/`.testkit` path reached by something other than a bare `node <path>` step. Bash
 * has no `--test` flag to signal "this is a suite", so for it the filename convention is the
 * only available signal. A `.test.mjs` path is NEVER filename-excluded: `node --test` CONTEXT
 * (see `addBlockPaths`) already removes every suite invocation of one, and two guards in THIS
 * repo — `pipeline.test.mjs`, `controls.test.mjs` (this very file) — are themselves entry points
 * literally named `*.test.mjs`, invoked with a bare `node <path>`; a blanket filename exclusion
 * would silently drop them from the derived set.
 */
function isNonNodeSuitePath(path) {
  return /\.test\.sh$/.test(path) || /\.testkit/.test(path)
}

/** Every `.claude/...` path on a NON-COMMENT line of lefthook.yml — not only `run:` lines, so a
 * multi-line `run: |`/`run: >-` block-scalar CONTINUATION line counts too. */
function fromLefthook(root) {
  const text = readFileSync(join(root, 'lefthook.yml'), 'utf8')
  const found = new Set()
  for (const raw of text.split('\n')) {
    if (/^\s*#/.test(raw)) continue
    for (const hit of raw.matchAll(CLAUDE_PATH_RE)) found.add(hit[0])
  }
  return found
}

/**
 * Every `.claude/...` path EXECUTED by a `run:` step in ANY `.github/workflows/*.yml` file —
 * list-item (`- run: ...`) and two-line step forms, single-line and block-scalar (`run: |`/
 * `run: >-`) bodies, whatever the interpreter prefix (`node`, `bash`, `npx`, `pnpm exec node`, …).
 *
 * EXCLUSION RULE — a path is dropped when EITHER:
 *   (a) the run step's first non-blank content line invokes `node --test` — every following
 *       continuation line in that step is an ARGUMENT to that invocation (a file `--test` loads),
 *       never a step that runs a guard directly; OR
 *   (b) the step's own command is not a bare `node <path>` invocation (e.g. `bash`, `npx`, a
 *       shell wrapper) AND the path's filename matches the suite convention for a runner
 *       with no `--test`-style flag: `*.test.sh` or contains `.testkit` (`isNonNodeSuitePath`).
 * `*.test.mjs` is never filename-excluded — see `isNonNodeSuitePath`'s own doc for why.
 */
function fromCi(root) {
  const dir = join(root, '.github/workflows')
  const found = new Set()
  for (const entry of readdirSync(dir).sort()) {
    if (!/\.ya?ml$/.test(entry)) continue
    forEachRunStep(readFileSync(join(dir, entry), 'utf8'), (block) => addBlockPaths(block, found))
  }
  return found
}

/** Collect every non-excluded `.claude/...` path in a run step's body. */
function addBlockPaths(block, found) {
  const firstContent = block.find((l) => l.trim() !== '') ?? ''
  if (/^\s*node\s+--test\b/.test(firstContent)) return
  const nodeDirect = /^\s*node\s+(?!--test\b)\S/.test(firstContent)
  for (const raw of block) {
    if (/^\s*#/.test(raw)) continue
    for (const hit of raw.matchAll(CLAUDE_PATH_RE)) {
      if (!nodeDirect && isNonNodeSuitePath(hit[0])) continue
      found.add(hit[0])
    }
  }
}

/** Every `.claude/...` path in a `.claude/settings.json` hook command, across EVERY hook EVENT
 * (`PreToolUse`, `PostToolUse`, `Stop`, …) — a `Stop` hook is not harmless; it can still block. */
function fromSettings(root) {
  const settings = JSON.parse(readFileSync(join(root, '.claude/settings.json'), 'utf8'))
  const found = new Set()
  for (const eventEntries of Object.values(settings.hooks ?? {})) {
    for (const entry of eventEntries ?? []) {
      for (const h of entry.hooks ?? []) {
        for (const hit of String(h.command ?? '').matchAll(CLAUDE_PATH_RE)) found.add(hit[0])
      }
    }
  }
  return found
}

function deriveGuardSet(root) {
  const found = new Set()
  for (const p of fromLefthook(root)) found.add(p)
  for (const p of fromCi(root)) found.add(p)
  for (const p of fromSettings(root)) found.add(p)
  return found
}

const derived = deriveGuardSet(ROOT)
const registered = new Set(registeredPaths)

const unregistered = [...derived].filter((p) => !registered.has(p)).sort()
const undiscoverable = [...registered].filter((p) => !derived.has(p)).sort()

unregistered.length === 0
  ? pass(`every wired guard is registered (${derived.size})`)
  : fail(`wired but not registered in pipeline.json guards: ${unregistered.join(', ')}`)

undiscoverable.length === 0
  ? pass(`every registered guard is actually wired (${registered.size})`)
  : fail(
      `registered in pipeline.json guards but not found wired anywhere: ${undiscoverable.join(', ')}`,
    )

// ---------------------------------------------------------------- (b) per-guard controls

const MARKER_RE = /^\s*\/\/ CONTROL: (red|green)\s*$/
const CALL_RE = /^\s*(?:test|it)(?:\.\w+)?\s*\(/
// `test('title', () =>`: nothing between the title and the callback.
const CONTROL_RE =
  /^\s*(?:test|it)\(\s*(['"`])(?:\\.|(?!\1)[^\\])*\1\s*,\s*(?:async\s+)?(?:\([^()]*\)|\w+)\s*=>/

/** Counts one suite's controls. A marker belongs to the test on the next code line. */
function checkSuite(root, suite, counts, problems) {
  const path = join(root, suite)
  if (!existsSync(path)) {
    problems.push(`suite ${suite} does not exist`)
    return
  }
  const lines = readFileSync(path, 'utf8').split('\n')
  for (let i = 0; i < lines.length; i++) {
    const colour = MARKER_RE.exec(lines[i])?.[1]
    if (!colour) continue
    const line = lines.slice(i + 1).find((l) => !/^\s*(?:\/\/.*)?$/.test(l)) ?? ''
    if (!CALL_RE.test(line)) {
      problems.push(`${suite}:${i + 1}: CONTROL: ${colour} marker has no test after it`)
      continue
    }
    counts[colour]++
    if (!CONTROL_RE.test(line)) {
      problems.push(`${suite}:${i + 1}: control is .skip/.todo — never runs, or has options`)
    }
  }
}

function checkGuardControls(root, guardPath, entry) {
  if (!Array.isArray(entry.suites) || entry.suites.length === 0) {
    fail(`${guardPath}: registry entry has no \`suites\``)
    return
  }
  const counts = { red: 0, green: 0 }
  const problems = []
  for (const suite of entry.suites) checkSuite(root, suite, counts, problems)
  if (counts.red === 0) problems.push('no CONTROL: red test in any registered suite')
  if (counts.green === 0) problems.push('no CONTROL: green test in any registered suite')

  problems.length === 0
    ? pass(`${guardPath}: ${counts.red} red + ${counts.green} green control(s)`)
    : fail(`${guardPath}: ${problems.join(' | ')}`)
}

for (const guardPath of registeredPaths) {
  const entry = guards[guardPath]
  if (entry !== null && typeof entry === 'object' && Object.hasOwn(entry, 'exempt')) {
    typeof entry.exempt === 'string' && entry.exempt.length > 0
      ? pass(`${guardPath}: exempt — ${entry.exempt}`)
      : fail(`${guardPath}: \`exempt\` must be a non-empty string`)
    continue
  }
  checkGuardControls(ROOT, guardPath, entry)
}

console.log(`\nResults: ${passed} passed, ${failed} failed`)
if (failed > 0) process.exit(1)
// Check-id: CHK-TEST-03 — Checks every wired guard has a red and a green control
