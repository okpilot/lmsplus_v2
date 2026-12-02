#!/usr/bin/env node
// Replays test-writer's claimed mutation rows. Spawned by check-test-writer-replay.mjs (--from-capture); not wired itself.
// Usage: node .claude/hooks/replay-mutation-rows.mjs --from-capture <capture.json>   (rows replayed against the capture's snapshot ref)
//        node .claude/hooks/replay-mutation-rows.mjs --from-report <file>            (HEAD plus dirty tree; manual reproduction)
// Exit 0 all OK; 1 any MISMATCH; 2 any FAULT.
// Known limits: claims are graded per test FILE (any failing test in it makes `red` hold); one json row satisfies
// its whole file; a shallow clone without refs/remotes/origin/master FAULTs; gitignored files are not copied into the scratch tree.
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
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
const ROW_LINE = /\b(it|test)(\.\w+)*\(|\b(expect|assert)\b|\.(to[A-Z]\w*|rejects|resolves)\b/
const MAX_BUFFER = 64 * 1024 * 1024
const FIELDS = ['test', 'target', 'find', 'replace']

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: MAX_BUFFER })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}

export function parseRows(text) {
  const blocks = [...text.matchAll(/```json[^\n]*\n([\s\S]*?)```/g)]
  if (blocks.length === 0) throw new Error('no fenced json block in the report')
  let rows
  try {
    rows = JSON.parse(blocks[blocks.length - 1][1])
  } catch (err) {
    throw new Error(`last json block is malformed: ${err.message}`)
  }
  if (!Array.isArray(rows)) throw new Error('last json block is not an array')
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

const isTest = (p) => /\.test\.(mjs|tsx?)$/.test(p) && !p.startsWith('apps/web/e2e/redteam/')
const isIntegration = (p) => /\.integration\.test\.tsx?$/.test(p)

function jsonRows(text) {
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
    const cells = line
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim())
    if (cells.length < 2) continue
    const test = cells[0].replace(/^`+|`+$/g, '').replace(/:\d+$/, '')
    if (!/\.test\.\w+$/.test(test)) continue
    const verdict = cells
      .slice(1)
      .reverse()
      .find((c) => c === 'red' || c === 'green' || c === 'unrun')
    if (verdict) rows.push({ test, verdict })
  }
  return rows
}

/** Problems with the report's shape against the expected test set; empty when acceptable. */
function checkReport(msg, expected) {
  if (!/^\s*MUTATIONS:/m.test(msg)) {
    return ['the final report has no `MUTATIONS:` line; add the MUTATIONS table and json block']
  }
  const json = jsonRows(msg)
  const table = parseTableRows(msg)
  const problems = []
  const unit = expected.filter((p) => !isIntegration(p))
  if (unit.length > 0 && json.length === 0) {
    problems.push(
      `changed tests exist (${unit.join(', ')}) but the json block has no rows (or says none in scope)`,
    )
  }
  const jsonTests = new Set(json.map((r) => String(r?.test).replace(/:\d+$/, '')))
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

/** Changed unit tests that need a json row: a runner exists and the diff touches an assertion line. */
function expectedRows(root, base, ref) {
  const gitOut = (args) => git(args, root)
  const fromCapture = ref !== null
  const range = fromCapture ? [base, ref] : [base]
  const names = new Set(
    gitOut(['diff', '--diff-filter=d', '--name-only', '-z', ...range])
      .split('\0')
      .filter(Boolean),
  )
  if (!fromCapture) {
    for (const p of gitOut(['ls-files', '--others', '--exclude-standard', '-z']).split('\0')) {
      if (p) names.add(p)
    }
  }
  const has = fromCapture
    ? (dir) =>
        spawnSync('git', ['cat-file', '-e', `${ref}:${dir === '.' ? '' : `${dir}/`}package.json`], {
          cwd: root,
        }).status === 0
    : undefined
  return [...names].filter((p) => {
    if (!isTest(p) || isIntegration(p)) return false
    if (!/\.test\.mjs$/.test(p) && packageOf(root, p, has) === '.') return false
    const tracked = spawnSync('git', ['cat-file', '-e', `${base}:${p}`], { cwd: root }).status === 0
    const text =
      !fromCapture && !existsSync(path.join(root, p))
        ? ''
        : !fromCapture && !tracked
          ? readFileSync(path.join(root, p), 'utf8')
          : gitOut(['diff', '--unified=0', ...range, '--', p])
    const changed =
      !fromCapture && !tracked
        ? text.split('\n')
        : text.split('\n').filter((l) => /^[+-](?![+-]{2} )/.test(l))
    return changed.some((l) => ROW_LINE.test(l))
  })
}

function packageOf(root, rel, has = (dir) => existsSync(path.join(root, dir, 'package.json'))) {
  let dir = path.dirname(rel)
  for (;;) {
    if (has(dir)) return dir
    if (dir === '.' || dir === '') return '.'
    dir = path.dirname(dir)
  }
}

function copyDirty(root, wt) {
  const parts = git(['status', '--porcelain', '--untracked-files=all', '-z'], root).split('\0')
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i]
    if (entry.length < 4) continue
    const code = entry.slice(0, 2)
    const rel = entry.slice(3)
    if (code[0] === 'R' || code[0] === 'C') {
      i++
      if (code[0] === 'R') rmSync(path.join(wt, parts[i]), { force: true })
    }
    const src = path.join(root, rel)
    if (!existsSync(src)) {
      rmSync(path.join(wt, rel), { force: true })
      continue
    }
    mkdirSync(path.dirname(path.join(wt, rel)), { recursive: true })
    copyFileSync(src, path.join(wt, rel))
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
  if (runner.kind === 'node') {
    const timeout = spawnTimeout()
    const r = await spawnSuite(runner.args, { cwd: wt, timeout, maxBuffer: MAX_BUFFER })
    assertSpawnUsable(label, r, timeout)
    return nodeVerdict(r, runner.abs)
  }
  const timeout = spawnTimeout()
  const dir = mkdtempSync(path.join(tmpdir(), 'replay-vitest-'))
  const outFile = path.join(dir, 'out.json')
  try {
    const r = spawnSync(
      'pnpm',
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
      { cwd: wt, encoding: 'utf8', timeout, maxBuffer: MAX_BUFFER },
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
  const fc = args.indexOf('--from-capture')
  const fr = args.indexOf('--from-report')
  const i = fc >= 0 ? fc : fr
  const fromCapture = fc >= 0
  if (i < 0 || !args[i + 1]) {
    console.log('FAULT - - usage: --from-capture <file> | --from-report <file>')
    return 2
  }
  let text
  let ref = 'HEAD'
  let expected = []
  const root = git(['rev-parse', '--show-toplevel'], process.cwd()).trim()
  let rows
  try {
    if (fromCapture) {
      const cap = JSON.parse(readFileSync(args[i + 1], 'utf8'))
      if (cap.error || typeof cap.message !== 'string' || typeof cap.ref !== 'string') {
        console.log(`FAULT - - capture failed: ${cap.error ?? 'no report or snapshot recorded'}`)
        return 2
      }
      text = cap.message
      ref = cap.ref
      const base = git(['merge-base', 'refs/remotes/origin/master', ref], root).trim()
      expected = expectedRows(root, base, ref)
      const problems = checkReport(text, expected)
      if (problems.length > 0) {
        for (const p of problems) console.log(`FAULT - - ${p}`)
        console.log(`SUMMARY ok=0 mismatch=0 fault=${problems.length}`)
        return 2
      }
      if (jsonRows(text).length === 0) {
        console.log('SUMMARY ok=0 mismatch=0 fault=0')
        return 0
      }
    } else {
      text = readFileSync(args[i + 1], 'utf8')
      const base = git(['merge-base', 'refs/remotes/origin/master', 'HEAD'], root).trim()
      const problems = checkReport(text, expectedRows(root, base, null))
      if (problems.length > 0) {
        for (const p of problems) console.log(`FAULT - - ${p}`)
        console.log(`SUMMARY ok=0 mismatch=0 fault=${problems.length}`)
        return 2
      }
    }
    rows = parseRows(text)
  } catch (err) {
    console.log(`FAULT - - ${err.message}`)
    return 2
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
    if (!fromCapture) copyDirty(root, wt)
    linkModules(root, wt)
    const baselines = new Map()
    let done = 0
    for (const row of rows) {
      if (Date.now() >= budget.deadline) budget.exceeded = true
      if (budget.exceeded) break
      try {
        const res = await gradeRow(wt, row, baselines, fromCapture ? wt : root)
        if (typeof res === 'string') say('OK', row, res)
        else say('MISMATCH', row, res.mismatch)
      } catch (err) {
        if (budget.exceeded) break
        say('FAULT', row, err.message.split('\n')[0])
      }
      done++
    }
    if (budget.exceeded) {
      console.log(`FAULT - - replay budget exceeded after ${done} rows`)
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
