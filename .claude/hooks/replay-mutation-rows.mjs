#!/usr/bin/env node
// Replays test-writer's claimed mutation rows. Spawned by check-test-writer-replay.mjs (--from-capture); not wired itself.
// Usage: node .claude/hooks/replay-mutation-rows.mjs --from-capture <capture.json>   (rows replayed against the capture's snapshot ref)
// Grades the claims the report makes; it never requires any. No json rows: exit 0.
// Exit 0 all OK; 1 any MISMATCH; 2 any FAULT.
// Known limits: claims are graded per test FILE (any failing test in it makes `red` hold); gitignored files are not copied into the scratch tree;
// `@repo/*` imports resolve to the live checkout's packages, not the snapshot's.
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  assertSingleOccurrence,
  assertSpawnUsable,
  cleanupWorktree,
  parseTap,
  prepareScratch,
  spawnSuite,
} from './run-mutations.mjs'

// A nested `node --test` under a test-runner parent would report through the parent, not exit non-zero.
delete process.env.NODE_TEST_CONTEXT
// Env read through an alias: not a Turborepo task, so the turbo env rule does not apply.
const ENV = process.env
let TIMEOUT_MS = Number(ENV.REPLAY_TIMEOUT_MS) || 120_000
const BUDGET_MS = Number(ENV.REPLAY_BUDGET_MS) || 400_000
const budget = { deadline: Infinity, exceeded: false }
const MAX_ROWS = 15
const MAX_BUFFER = 64 * 1024 * 1024
const FIELDS = ['test', 'target', 'find', 'replace']

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: MAX_BUFFER })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}

/** Rows of the last fenced json block; [] when the report has none. Throws on a malformed block. */
export function parseRows(text) {
  const blocks = [...text.matchAll(/```json[^\n]*\n([\s\S]*?)```/g)]
  if (blocks.length === 0) return []
  let rows
  try {
    rows = JSON.parse(blocks[blocks.length - 1][1])
  } catch (err) {
    throw new Error(`last json block is malformed: ${err.message}`)
  }
  if (!Array.isArray(rows)) throw new Error('last json block is not an array')
  if (rows.length > MAX_ROWS)
    throw new Error(`the json block has ${rows.length} rows; at most ${MAX_ROWS} rows`)
  rows.forEach((row, i) => {
    if (row === null || typeof row !== 'object') throw new Error(`row ${i} is not an object`)
    for (const f of FIELDS) {
      if (typeof row[f] !== 'string')
        throw new Error(`row ${i}: field "${f}" missing or not a string`)
    }
    if (row.claim !== 'red' && row.claim !== 'green') {
      throw new Error(`row ${i}: claim must be "red" or "green", got ${JSON.stringify(row.claim)}`)
    }
    row.test = row.test.replace(/:\d+$/, '')
    if (row.find === row.replace) throw new Error(`row ${i}: find equals replace`)
    if (/\.(test|spec)\.\w+$/.test(row.target)) {
      throw new Error(`row ${i}: target ${row.target} is a test file`)
    }
    for (const f of ['test', 'target']) {
      if (!safeRel(row[f])) throw new Error(`row ${i}: ${f} path is not a plain relative path`)
    }
  })
  return rows
}

/** Relative, no `..` and no `node_modules` segment. */
function safeRel(p) {
  if (!p || path.isAbsolute(p) || path.win32.isAbsolute(p)) return false
  return !p.split(/[\\/]/).some((seg) => seg === '..' || seg === 'node_modules')
}

function packageOf(root, rel) {
  let dir = path.dirname(rel)
  for (;;) {
    if (existsSync(path.join(root, dir, 'package.json'))) return dir
    if (dir === '.' || dir === '') return '.'
    dir = path.dirname(dir)
  }
}

function linkModules(root, wt) {
  const dirs = ['apps/web', ...(existsSync(path.join(root, 'packages')) ? listPackages(root) : [])]
  for (const d of dirs) {
    const nm = path.join(root, d, 'node_modules')
    const dest = path.join(wt, d, 'node_modules')
    if (existsSync(nm) && !existsSync(dest) && existsSync(path.join(wt, d))) symlinkSync(nm, dest)
  }
}

function listPackages(root) {
  const r = spawnSync('ls', ['-1', path.join(root, 'packages')], { encoding: 'utf8' })
  return r.stdout
    .split('\n')
    .filter(Boolean)
    .map((p) => `packages/${p}`)
}

/** Resolve how to run `test` from the scratch root. Returns { kind, ... } or throws. */
function runnerFor(wt, test, pkgDir) {
  if (/\.integration\.test\.tsx?$/.test(test)) throw new Error('integration test is not replayable')
  const abs = path.join(wt, test)
  if (/\.test\.mjs$/.test(test)) {
    return { kind: 'node', abs, args: ['--test', '--test-reporter=tap', abs] }
  }
  if (/\.test\.tsx?$/.test(test) && pkgDir !== '.') {
    const name = JSON.parse(readFileSync(path.join(wt, pkgDir, 'package.json'), 'utf8')).name
    if (!name) throw new Error(`package ${pkgDir} has no name`)
    return { kind: 'vitest', name, abs }
  }
  throw new Error(`no runner for ${test}`)
}

/** Graded vitest JSON: 'green', 'red' (a test failed) or 'broken' (suite failed without a failed test). */
function vitestVerdict(r, outFile) {
  if (r.status === 0) return 'green'
  let json
  try {
    json = JSON.parse(readFileSync(outFile, 'utf8'))
  } catch {
    return 'broken'
  }
  return json.numFailedTests > 0 ? 'red' : 'broken'
}

/** Verdict of a node --test TAP run: red only when a test (not the file-level point) failed. */
function nodeVerdict(r, abs) {
  if (r.status === 0) return 'green'
  let tap
  try {
    tap = parseTap(r.stdout)
  } catch {
    return 'broken'
  }
  const real = tap.failed.filter((n) => n !== abs && path.resolve(n) !== abs)
  return real.length > 0 ? 'red' : 'broken'
}

/** Timeout for the next spawn, capped by the replay budget; marks the budget spent when none is left. */
function spawnTimeout() {
  const left = budget.deadline - Date.now()
  if (left <= 0) {
    budget.exceeded = true
    throw new Error('replay budget exceeded')
  }
  return Math.min(TIMEOUT_MS, left)
}

/** Remove replay worktrees abandoned by a killed run: own prefix, holder older than the budget plus 60 s. */
function sweepStale(root) {
  try {
    const prefix = path.join(tmpdir(), 'replay-wt-')
    for (const line of git(['worktree', 'list', '--porcelain'], root).split('\n')) {
      if (!line.startsWith('worktree ')) continue
      const wt = line.slice(9)
      if (!wt.startsWith(prefix) || !/^replay-wt-[^/]+\/wt$/.test(path.relative(tmpdir(), wt)))
        continue
      const holder = path.dirname(wt)
      if (Date.now() - statSync(holder).mtimeMs > BUDGET_MS + 60_000) {
        rmSync(holder, { recursive: true, force: true })
      }
    }
    git(['worktree', 'prune'], root)
  } catch {
    /* best effort; a stale entry only costs disk */
  }
}

/** Run the suite; resolves to 'green' | 'red' | 'broken'. Throws on timeout or spawn fault. */
async function runSuite(wt, runner, label) {
  const timeout = spawnTimeout()
  if (runner.kind === 'node') {
    const r = await spawnSuite(runner.args, {
      cwd: wt,
      timeout,
      maxBuffer: MAX_BUFFER,
      detached: true,
    })
    assertSpawnUsable(label, r, timeout)
    return nodeVerdict(r, runner.abs)
  }
  const dir = mkdtempSync(path.join(tmpdir(), 'replay-vitest-'))
  const outFile = path.join(dir, 'out.json')
  try {
    const r = await spawnSuite(
      [
        '--filter',
        runner.name,
        'exec',
        'vitest',
        'run',
        '--reporter=json',
        `--outputFile=${outFile}`,
        runner.abs,
      ],
      { command: 'pnpm', cwd: wt, timeout, maxBuffer: MAX_BUFFER, detached: true },
    )
    assertSpawnUsable(label, r, timeout)
    return vitestVerdict(r, outFile)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const inside = (wt, rel) => {
  const abs = path.resolve(wt, rel)
  return abs.startsWith(wt + path.sep)
}

async function gradeRow(wt, row, baselines, root) {
  const id = `${row.test} ${row.target}`
  if (!inside(wt, row.test) || !inside(wt, row.target))
    throw new Error('path escapes the scratch tree')
  const tp = packageOf(root, row.test)
  if (tp !== packageOf(root, row.target)) {
    throw new Error('target and test are in different workspace packages')
  }
  const runner = runnerFor(wt, row.test, tp)
  if (!baselines.has(row.test)) baselines.set(row.test, runSuite(wt, runner, `${id} baseline`))
  let base
  try {
    base = await baselines.get(row.test)
  } catch (err) {
    throw new Error(`baseline run failed: ${err.message}`)
  }
  if (base !== 'green') throw new Error('baseline red: the suite fails unmutated')
  const file = path.join(wt, row.target)
  const original = readFileSync(file, 'utf8')
  assertSingleOccurrence(original, row.find, id)
  writeFileSync(
    file,
    original.replace(row.find, () => row.replace),
    'utf8',
  )
  let verdict
  try {
    verdict = await runSuite(wt, runner, id)
  } finally {
    writeFileSync(file, original, 'utf8')
  }
  if (readFileSync(file, 'utf8') !== original) throw new Error('restore verification failed')
  if (verdict === 'broken') throw new Error('mutation broke the module (no test failed)')
  const wentRed = verdict === 'red'
  if (wentRed === (row.claim === 'red')) return `claim ${row.claim} held`
  return { mismatch: `claimed ${row.claim}, suite went ${wentRed ? 'red' : 'green'}` }
}

export async function main(args) {
  const i = args.indexOf('--from-capture')
  if (i < 0 || !args[i + 1]) {
    console.log('FAULT - - usage: --from-capture <file>')
    return 2
  }
  const root = git(['rev-parse', '--show-toplevel'], process.cwd()).trim()
  let rows
  let ref
  try {
    const cap = JSON.parse(readFileSync(args[i + 1], 'utf8'))
    if (cap.error || typeof cap.message !== 'string' || typeof cap.ref !== 'string') {
      console.log(`FAULT - - capture failed: ${cap.error ?? 'no report or snapshot recorded'}`)
      return 2
    }
    ref = cap.ref
    rows = parseRows(cap.message)
  } catch (err) {
    console.log(`FAULT - - ${err.message}`)
    return 2
  }
  if (rows.length === 0) {
    console.log('SUMMARY ok=0 mismatch=0 fault=0')
    return 0
  }
  if (!ENV.REPLAY_TIMEOUT_MS) {
    const files = new Set(rows.map((r) => r.test)).size
    TIMEOUT_MS = Math.max(30_000, Math.min(90_000, Math.floor(450_000 / (rows.length + files))))
  }
  sweepStale(root)
  budget.deadline = Date.now() + BUDGET_MS
  const holder = mkdtempSync(path.join(tmpdir(), 'replay-wt-'))
  const wt = path.join(holder, 'wt')
  let prepared = false
  const counts = { OK: 0, MISMATCH: 0, FAULT: 0 }
  const say = (kind, row, reason) => {
    counts[kind]++
    console.log(`${kind} ${row.test} ${row.target} ${reason}`)
  }
  try {
    prepareScratch(root, wt, ref)
    prepared = true
    linkModules(root, wt)
    const baselines = new Map()
    let done = 0
    for (const row of rows) {
      if (Date.now() >= budget.deadline) budget.exceeded = true
      if (budget.exceeded) break
      try {
        const res = await gradeRow(wt, row, baselines, wt)
        if (typeof res === 'string') say('OK', row, res)
        else say('MISMATCH', row, res.mismatch)
      } catch (err) {
        if (budget.exceeded) break
        say('FAULT', row, err.message.split('\n')[0])
      }
      done++
    }
    if (budget.exceeded) {
      console.log(
        `FAULT - - replay budget exceeded after ${done} rows (budget ${BUDGET_MS / 1000} s)`,
      )
      counts.FAULT++
    }
  } catch (err) {
    console.log(`FAULT - - ${err.message.split('\n')[0]}`)
    counts.FAULT++
  } finally {
    if (prepared) cleanupWorktree(root, wt)
    rmSync(holder, { recursive: true, force: true })
  }
  console.log(`SUMMARY ok=${counts.OK} mismatch=${counts.MISMATCH} fault=${counts.FAULT}`)
  return counts.FAULT ? 2 : counts.MISMATCH ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2))
}
