#!/usr/bin/env node
// Replays test-writer's claimed mutation rows. Spawned by check-test-writer-replay.mjs (--from-capture); not wired itself.
// Usage: node .claude/hooks/replay-mutation-rows.mjs --from-capture <capture.json>   (rows replayed against the capture's snapshot ref)
// Grades the claims the report makes; it never requires any. Prints `WARNING: ...` for every row it cannot grade.
// Exit 0 no graded row is false (ungraded rows only warn); 1 any MISMATCH (a claim proven false); 2 any FAULT
// (unparseable last json block, find equals replace, test-file target, find absent or twice, path escape, failed restore).
// Known limits: claims are graded per test FILE (any failing test in it makes `red` hold, so a `green` claim on a red file is ungraded); gitignored files are not copied into the scratch tree;
// `@repo/*` imports resolve to the live checkout's packages, not the snapshot's.
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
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
const BUDGET_MS = Number(ENV.REPLAY_BUDGET_MS) || 300_000
const budget = { deadline: Infinity, exceeded: false }
/** Process-group leaders of the suites running now; the signal handler kills them. */
const livePids = new Set()
const scratch = { root: null, wt: null, holder: null, prepared: false }

/** Synchronous teardown for SIGINT/SIGTERM: kill every live suite group, drop the worktree and holder. */
function interrupted(code) {
  for (const pid of livePids) {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      /* already gone */
    }
  }
  try {
    if (scratch.prepared) cleanupWorktree(scratch.root, scratch.wt)
  } catch {
    /* sweepStale is the backstop */
  }
  if (scratch.holder) rmSync(scratch.holder, { recursive: true, force: true })
  process.exit(code)
}
const MAX_ROWS = 15
const MAX_BUFFER = 64 * 1024 * 1024

/** A row that cannot be graded: a warning, never a verdict. */
class Ungraded extends Error {}
const FIELDS = ['test', 'target', 'find', 'replace']

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: MAX_BUFFER })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}

/**
 * Rows of the last fenced json block that parses as an array.
 * { rows: well-formed rows, malformed: [{ i (1-based), reason }], ignored: count of non-array blocks,
 * over: rows past MAX_ROWS, cut before any check }.
 * Throws when the last block is not parseable json, or on a well-formed row that is unsafe to run.
 */
export function parseRows(text) {
  const blocks = [...text.matchAll(/^```json[^\n]*\n([\s\S]*?)\n```[ \t\r]*$/gm)]
  const none = { rows: [], malformed: [], ignored: 0, over: 0 }
  if (blocks.length === 0) return none
  const parsed = blocks.map((b, k) => {
    if (b[1].trim().toLowerCase() === 'none') return []
    try {
      return JSON.parse(b[1])
    } catch (err) {
      if (k === blocks.length - 1) throw new Error(`last json block is malformed: ${err.message}`)
      return undefined
    }
  })
  const arrays = parsed.filter(Array.isArray)
  const ignored = parsed.filter((v) => v !== undefined && !Array.isArray(v)).length
  if (arrays.length === 0) return { ...none, ignored }
  const rows = []
  const malformed = []
  const all = arrays[arrays.length - 1]
  const over = Math.max(0, all.length - MAX_ROWS)
  all.slice(0, MAX_ROWS).forEach((row, k) => {
    const i = k + 1
    const reason = shapeProblem(row)
    if (reason) {
      malformed.push({ i, reason })
      return
    }
    row.test = row.test.replace(/(:\d+){1,2}$/, '')
    row.target = row.target.replace(/(:\d+){1,2}$/, '')
    if (row.find === row.replace) throw new Error(`row ${i}: find equals replace`)
    if (/\.(test|spec)\.\w+$/.test(row.target)) {
      throw new Error(`row ${i}: target ${row.target} is a test file`)
    }
    for (const f of ['test', 'target']) {
      if (!safeRel(row[f])) throw new Error(`row ${i}: ${f} path is not a plain relative path`)
    }
    if (!/\.(test|spec)\.\w+$/.test(row.test)) {
      malformed.push({ i, reason: `test "${row.test}" is not a test file path` })
      return
    }
    row.i = i
    rows.push(row)
  })
  return { rows, malformed, ignored, over }
}

/** C0 control characters and DEL. */
function hasControlChar(s) {
  return [...s].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
}

/** Why a row's fields cannot be graded, or '' when they can. */
function shapeProblem(row) {
  if (row === null || typeof row !== 'object') return 'not an object'
  for (const f of FIELDS) {
    if (typeof row[f] !== 'string') return `field "${f}" missing or not a string`
  }
  for (const f of ['test', 'target']) {
    if (hasControlChar(row[f])) return `field "${f}" contains a control character`
  }
  if (row.claim !== 'red' && row.claim !== 'green') {
    return `claim must be "red" or "green", got ${JSON.stringify(row.claim)}`
  }
  return ''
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

/** `root` when it has node_modules, else the main checkout (linked worktrees carry none). */
function modulesRootFor(root) {
  if (existsSync(path.join(root, 'node_modules'))) return root
  const r = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: root,
    encoding: 'utf8',
  })
  return r.status === 0 && r.stdout.trim() ? path.dirname(r.stdout.trim()) : root
}

function linkModules(root, wt, modRoot = root) {
  const dirs = ['apps/web', ...(existsSync(path.join(root, 'packages')) ? listPackages(root) : [])]
  for (const d of dirs) {
    const nm = path.join(modRoot, d, 'node_modules')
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
  if (/\.integration\.test\.tsx?$/.test(test))
    throw new Ungraded('integration test is not replayable')
  const abs = path.join(wt, test)
  if (/\.test\.mjs$/.test(test)) {
    return { kind: 'node', abs, args: ['--test', '--test-reporter=tap', abs] }
  }
  if (/\.test\.tsx?$/.test(test) && pkgDir !== '.') {
    const name = JSON.parse(readFileSync(path.join(wt, pkgDir, 'package.json'), 'utf8')).name
    if (!name) throw new Ungraded(`package ${pkgDir} has no name`)
    return { kind: 'vitest', name, abs }
  }
  throw new Ungraded(`no runner for ${test}`)
}

/** Graded vitest JSON: 'green', 'red' (a test failed) or 'broken' (suite failed without a failed test). */
export function vitestVerdict(status, outFile, abs) {
  let json
  try {
    json = JSON.parse(readFileSync(outFile, 'utf8'))
  } catch {
    return 'broken'
  }
  const entry = (Array.isArray(json.testResults) ? json.testResults : []).find(
    (e) => typeof e?.name === 'string' && sameFile(e.name, abs),
  )
  if (!entry) return 'broken'
  const items = Array.isArray(entry.assertionResults) ? entry.assertionResults : []
  const failed = items.some((a) => a.status === 'failed')
  if (status === 0) return items.length > 0 && !failed ? 'green' : 'broken'
  return failed ? 'red' : 'broken'
}

/** Same path, or the same file after resolving links. */
function sameFile(a, b) {
  if (path.resolve(a) === path.resolve(b)) return true
  try {
    return realpathSync(a) === realpathSync(b)
  } catch {
    return false
  }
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
      try {
        if (Date.now() - statSync(holder).mtimeMs <= BUDGET_MS + 60_000) continue
        rmSync(holder, { recursive: true, force: true })
      } catch {
        // holder already gone: prune drops the entry
      }
    }
  } catch {
    /* best effort; a stale entry only costs disk */
  }
  try {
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
      onSpawn: livePids.add.bind(livePids),
      onClose: livePids.delete.bind(livePids),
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
      {
        command: 'pnpm',
        cwd: wt,
        timeout,
        maxBuffer: MAX_BUFFER,
        detached: true,
        onSpawn: livePids.add.bind(livePids),
        onClose: livePids.delete.bind(livePids),
      },
    )
    assertSpawnUsable(label, r, timeout, 'pnpm')
    return vitestVerdict(r.status, outFile, runner.abs)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const inside = (wt, rel) => {
  const abs = path.resolve(wt, rel)
  return abs.startsWith(wt + path.sep)
}

async function gradeRow(wt, row, baselines, root, warned) {
  const id = `${row.test} ${row.target}`
  if (!inside(wt, row.test) || !inside(wt, row.target))
    throw new Error('path escapes the scratch tree')
  const tp = packageOf(root, row.test)
  if (tp !== packageOf(root, row.target)) {
    throw new Ungraded('target and test are in different workspace packages')
  }
  const runner = runnerFor(wt, row.test, tp)
  const file = path.join(wt, row.target)
  let original
  try {
    original = readFileSync(file, 'utf8')
  } catch (err) {
    throw new Ungraded(`target unreadable: ${err.code ?? err.message}`)
  }
  if (!realpathSync(file).startsWith(realpathSync(wt) + path.sep)) {
    throw new Ungraded('target resolves outside the scratch tree')
  }
  assertSingleOccurrence(original, row.find, id)
  if (!baselines.has(row.test)) baselines.set(row.test, runSuite(wt, runner, `${id} baseline`))
  let base
  try {
    base = await baselines.get(row.test)
  } catch (err) {
    if (budget.exceeded) throw err
    base = `run failed: ${err.message.split('\n')[0]}`
  }
  if (base !== 'green') {
    if (!warned.has(row.test)) {
      warned.add(row.test)
      console.log(`WARNING: ${row.test} baseline ${base} — rows ungraded`)
    }
    return { skipped: true }
  }
  writeFileSync(
    file,
    original.replace(row.find, () => row.replace),
    'utf8',
  )
  let verdict
  try {
    verdict = await runSuite(wt, runner, id)
  } catch (err) {
    if (budget.exceeded) throw err
    verdict = new Ungraded(err.message.split('\n')[0])
  } finally {
    writeFileSync(file, original, 'utf8')
  }
  if (readFileSync(file, 'utf8') !== original) throw new Error('restore verification failed')
  if (verdict instanceof Ungraded) throw verdict
  if (verdict === 'broken') throw new Ungraded('mutation broke the module (no test failed)')
  const wentRed = verdict === 'red'
  if (wentRed && row.claim === 'green') {
    return {
      warn: `row ${row.i} green claim not gradable per test (another test in ${row.test} went red) \u2014 ungraded`,
    }
  }
  if (wentRed === (row.claim === 'red')) return `claim ${row.claim} held`
  return { mismatch: `claimed ${row.claim}, suite went ${wentRed ? 'red' : 'green'}` }
}

/** Last stdout lines: counts and the exit code. */
function finish(counts, total) {
  const graded = counts.OK + counts.MISMATCH
  if (total > 0 && graded === 0) console.log('WARNING: no row graded')
  console.log(
    `SUMMARY ok=${counts.OK} mismatch=${counts.MISMATCH} fault=${counts.FAULT} graded=${graded} ungraded=${total - graded}`,
  )
  return counts.FAULT ? 2 : counts.MISMATCH ? 1 : 0
}

export async function main(args) {
  const i = args.indexOf('--from-capture')
  if (i < 0 || !args[i + 1]) {
    console.log('FAULT - - usage: --from-capture <file>')
    return 2
  }
  const root = git(['rev-parse', '--show-toplevel'], process.cwd()).trim()
  const none = { OK: 0, MISMATCH: 0, FAULT: 0 }
  let rows
  let malformed
  let ref
  let over
  const text = readFileSync(args[i + 1], 'utf8')
  try {
    const cap = JSON.parse(text)
    if (cap.error || typeof cap.message !== 'string' || typeof cap.ref !== 'string') {
      console.log(
        `WARNING: capture failed: ${cap.error ?? 'no report or snapshot recorded'} — claims unchecked`,
      )
      return finish(none, 0)
    }
    ref = cap.ref
    const parsed = parseRows(cap.message)
    rows = parsed.rows
    malformed = parsed.malformed
    over = parsed.over
    for (let k = 0; k < parsed.ignored; k++) console.log('WARNING: ignored a non-array json block')
  } catch (err) {
    console.log(`FAULT - - ${err.message}`)
    return finish({ OK: 0, MISMATCH: 0, FAULT: 1 }, 0)
  }
  for (const m of malformed)
    console.log(`WARNING: row ${m.i} malformed (${m.reason}) \u2014 ungraded`)
  if (over > 0) console.log(`WARNING: ${over} rows over the cap of ${MAX_ROWS} ungraded`)
  const total = rows.length + malformed.length + over
  if (rows.length === 0 && total > 0) return finish(none, total)
  if (rows.length === 0) {
    const head = path.basename(args[i + 1], '.json')
    console.log(`WARNING: test-writer made no mutation claims for ${head} — nothing replayed`)
    return finish(none, 0)
  }
  if (!ENV.REPLAY_TIMEOUT_MS) {
    const files = new Set(rows.map((r) => r.test)).size
    TIMEOUT_MS = Math.max(30_000, Math.min(90_000, Math.floor(BUDGET_MS / (rows.length + files))))
  }
  sweepStale(root)
  budget.deadline = Date.now() + BUDGET_MS
  const holder = mkdtempSync(path.join(tmpdir(), 'replay-wt-'))
  const wt = path.join(holder, 'wt')
  Object.assign(scratch, { root, wt, holder, prepared: false })
  process.once('SIGINT', () => interrupted(130))
  process.once('SIGTERM', () => interrupted(143))
  const counts = { OK: 0, MISMATCH: 0, FAULT: 0 }
  const say = (kind, row, reason) => {
    counts[kind]++
    console.log(`${kind} ${row.test} ${row.target} ${reason}`)
  }
  try {
    try {
      const modRoot = modulesRootFor(root)
      prepareScratch(root, wt, ref, modRoot)
      scratch.prepared = true
      linkModules(root, wt, modRoot)
    } catch (err) {
      console.log(
        `WARNING: scratch tree not prepared (${err.message.split('\n')[0]}) — ${rows.length} rows ungraded`,
      )
      return finish(counts, total)
    }
    const baselines = new Map()
    const warned = new Set()
    let done = 0
    for (const row of rows) {
      if (Date.now() >= budget.deadline) budget.exceeded = true
      if (budget.exceeded) break
      try {
        const res = await gradeRow(wt, row, baselines, wt, warned)
        if (typeof res === 'string') say('OK', row, res)
        else if (res.mismatch) say('MISMATCH', row, res.mismatch)
        else if (res.warn) console.log(`WARNING: ${res.warn}`)
      } catch (err) {
        if (budget.exceeded) break
        if (err instanceof Ungraded) {
          console.log(
            `WARNING: ${row.test} not replayable (${err.message.split('\n')[0]}) — row ungraded`,
          )
        } else say('FAULT', row, err.message.split('\n')[0])
      }
      done++
    }
    if (budget.exceeded) {
      console.log(
        `WARNING: replay budget (${BUDGET_MS / 1000} s) exhausted — ${rows.length - done} rows ungraded`,
      )
    }
  } finally {
    try {
      if (scratch.prepared) cleanupWorktree(root, wt)
      scratch.prepared = false
      rmSync(holder, { recursive: true, force: true })
    } catch (err) {
      console.log(`WARNING: replay scratch cleanup failed (${err.message.split('\n')[0]})`)
    }
  }
  return finish(counts, total)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await main(process.argv.slice(2))
  } catch (err) {
    console.error(
      `WARNING: replay crashed (${String(err?.message ?? err).split('\n')[0]}) \u2014 ungraded`,
    )
    process.exitCode = 3
  }
}
