#!/usr/bin/env node
// test-writer-stop.mjs — SubagentStop hook (matcher `test-writer`). Exit 2 keeps the subagent running.
// Requires the test-writer's MUTATIONS report to cover every changed unit test and the replay
// (replay-mutation-rows.mjs, spawned) to pass. The 3rd failed stop of one agent_id allows and writes
// `<common-dir parent>/.claude/review-gate.replay-failed`, which check-review-gate-lock.mjs treats as a
// commit block for production paths in that checkout.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Env read through an alias: not a Turborepo task, so the turbo env rule does not apply.
const ENV = process.env
const HERE = path.dirname(fileURLToPath(import.meta.url))
const IS_TEST = ENV.NODE_ENV === 'test'
const SPAWN_TIMEOUT_MS = (IS_TEST && Number(ENV.TEST_WRITER_STOP_TIMEOUT_MS)) || 480_000
const REPLAY_SCRIPT = (IS_TEST && ENV.REPLAY_SCRIPT) || path.join(HERE, 'replay-mutation-rows.mjs')
const MAX_ATTEMPTS = 3
const MAX_OUTPUT = 8000

const git = (cwd, args) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: 30_000,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

function readStdin() {
  try {
    return readFileSync(0, 'utf8')
  } catch {
    return ''
  }
}

/** Directory holding `.claude/` state: REVIEW_GATE_ROOT, else the parent of git's common dir. */
function stateRoot(cwd) {
  if (ENV.REVIEW_GATE_ROOT) return path.resolve(ENV.REVIEW_GATE_ROOT)
  const common = git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim()
  return path.dirname(common)
}

function tryGit(cwd, args, fallback) {
  try {
    return git(cwd, args).trim()
  } catch {
    return fallback
  }
}

function writeMarker(base, info) {
  const file = path.join(base, '.claude', 'review-gate.replay-failed')
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(info))
}

const isTest = (p) => /\.test\.[^/]+$/.test(p) && !p.startsWith('apps/web/e2e/redteam/')
const isIntegration = (p) => /\.integration\.test\.tsx?$/.test(p)

function expectedTests(root) {
  const changed = git(root, ['diff', '--name-only', '-z', 'HEAD']).split('\0')
  const fresh = git(root, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0')
  return [...new Set([...changed, ...fresh].filter(Boolean))].filter(isTest)
}

function parseJsonRows(text) {
  const blocks = [...text.matchAll(/```json[^\n]*\n([\s\S]*?)```/g)]
  if (blocks.length === 0) return []
  try {
    const rows = JSON.parse(blocks[blocks.length - 1][1])
    return Array.isArray(rows) ? rows : []
  } catch {
    return []
  }
}

function parseTableRows(text) {
  const rows = []
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*([^\s|:]+?)(?::\d+)?\s*\|[^|]*\|\s*(red|green|unrun)\s*\|/)
    if (m) rows.push({ test: m[1], verdict: m[2] })
  }
  return rows
}

/** Problems with the report's shape against the expected test set; empty when acceptable. */
function checkReport(msg, expected) {
  if (typeof msg !== 'string' || !/^\s*MUTATIONS:/m.test(msg)) {
    return ['the final report has no `MUTATIONS:` line; add the MUTATIONS table and json block']
  }
  const json = parseJsonRows(msg)
  const table = parseTableRows(msg)
  const problems = []
  const unit = expected.filter((p) => !isIntegration(p))
  if (expected.length > 0 && json.length === 0) {
    problems.push(
      `changed tests exist (${expected.join(', ')}) but the json block has no rows (or says none in scope)`,
    )
  }
  const jsonTests = new Set(json.map((r) => r?.test))
  // An empty json block is reported once above, not once per file.
  for (const p of json.length > 0 ? unit : []) {
    if (!jsonTests.has(p)) problems.push(`changed unit test ${p} has no json mutation row`)
  }
  for (const r of table) {
    if (r.verdict === 'unrun' && !isIntegration(r.test)) {
      problems.push(`unit test ${r.test} is marked unrun; run its mutation`)
    }
  }
  return problems
}

function attemptsFile(base, id) {
  return path.join(base, '.claude', 'replay-attempts', id.replace(/[^\w.-]/g, '_'))
}

function main() {
  let input
  try {
    input = JSON.parse(readStdin())
  } catch {
    input = null
  }
  const cwd = (input && typeof input.cwd === 'string' && input.cwd) || process.cwd()
  const root = tryGit(cwd, ['rev-parse', '--show-toplevel'], cwd)
  const base = stateRoot(cwd)
  const branch = tryGit(root, ['rev-parse', '--abbrev-ref', 'HEAD'], '')
  const agentId = input && typeof input.agent_id === 'string' ? input.agent_id : ''
  const marker = (output) =>
    writeMarker(base, { toplevel: root, branch, agent_id: agentId, output })

  if (!input || !agentId) {
    marker('test-writer-stop: unparseable stdin or no agent_id; replay not enforced')
    return 0
  }
  if (input.agent_type !== 'test-writer') return 0

  const counter = attemptsFile(base, agentId)
  const fail = (output) => {
    const prior = existsSync(counter) ? Number.parseInt(readFileSync(counter, 'utf8'), 10) || 0 : 0
    const n = prior + 1
    mkdirSync(path.dirname(counter), { recursive: true })
    writeFileSync(counter, String(n))
    const text = String(output).slice(-MAX_OUTPUT)
    if (n >= MAX_ATTEMPTS) {
      marker(text)
      return 0
    }
    process.stderr.write(
      `test-writer-stop: attempt ${n}/${MAX_ATTEMPTS} failed. Fix and finish again.\n${text}\n`,
    )
    return 2
  }

  const msg = input.last_assistant_message
  const expected = expectedTests(root)
  const problems = checkReport(msg, expected)
  if (problems.length > 0) return fail(problems.join('\n'))

  const rows = parseJsonRows(msg)
  if (rows.length > 0) {
    const dir = mkdtempSync(path.join(tmpdir(), 'tws-report-'))
    const report = path.join(dir, 'report.md')
    writeFileSync(report, msg)
    const files = new Set(rows.map((r) => r?.test)).size
    const timeout = Math.min(90_000, Math.floor(450_000 / (rows.length + files)))
    let r
    try {
      r = spawnSync(process.execPath, [REPLAY_SCRIPT, '--from-report', report], {
        cwd: root,
        encoding: 'utf8',
        timeout: SPAWN_TIMEOUT_MS,
        killSignal: 'SIGKILL',
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, REPLAY_TIMEOUT_MS: String(timeout) },
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
    if (r.error || r.signal || r.status !== 0) {
      const why = r.error
        ? r.error.message
        : r.signal
          ? `killed by ${r.signal}`
          : `exit ${r.status}`
      return fail(`replay failed (${why})\n${out}`)
    }
  }

  const markerFile = path.join(base, '.claude', 'review-gate.replay-failed')
  try {
    if (JSON.parse(readFileSync(markerFile, 'utf8')).toplevel === root) rmSync(markerFile)
  } catch {
    // no marker, or unreadable: nothing of this checkout's to clear
  }
  rmSync(counter, { force: true })
  return 0
}

try {
  process.exitCode = main()
} catch (err) {
  try {
    const cwd = process.cwd()
    writeMarker(stateRoot(cwd), {
      toplevel: tryGit(cwd, ['rev-parse', '--show-toplevel'], cwd),
      branch: '',
      agent_id: '',
      output: `test-writer-stop crashed: ${err?.message ?? err}`,
    })
  } catch {
    // nothing more to do
  }
  process.exitCode = 0
}
