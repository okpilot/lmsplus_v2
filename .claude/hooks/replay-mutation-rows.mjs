#!/usr/bin/env node
// Replays test-writer's claimed mutation rows. Enforcement body of test-writer-stop.mjs (spawned by it); not wired itself.
// Usage: node .claude/hooks/replay-mutation-rows.mjs --from-report <file>
// Exit 0 all OK; 1 any MISMATCH; 2 any FAULT.
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  assertSingleOccurrence,
  assertSpawnUsable,
  cleanupWorktree,
  prepareScratch,
  spawnSuite,
} from './run-mutations.mjs'

// A nested `node --test` under a test-runner parent would report through the parent, not exit non-zero.
delete process.env.NODE_TEST_CONTEXT
const TIMEOUT_MS = Number(process.env.REPLAY_TIMEOUT_MS) || 120_000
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
  })
  return rows
}

function packageOf(root, rel) {
  let dir = path.dirname(rel)
  for (;;) {
    if (existsSync(path.join(root, dir, 'package.json'))) return dir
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
    if (code[0] === 'R' || code[0] === 'C') i++
    const src = path.join(root, rel)
    if (!existsSync(src)) continue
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
  if (/\.test\.mjs$/.test(test)) return { kind: 'node', args: ['--test', test] }
  if (/\.test\.tsx?$/.test(test) && pkgDir !== '.') {
    const name = JSON.parse(readFileSync(path.join(wt, pkgDir, 'package.json'), 'utf8')).name
    if (!name) throw new Error(`package ${pkgDir} has no name`)
    return { kind: 'vitest', name, rel: path.relative(pkgDir, test) }
  }
  throw new Error(`no runner for ${test}`)
}

/** Run the suite; resolves to true when green, false when red. Throws on timeout or spawn fault. */
async function runGreen(wt, runner, label) {
  if (runner.kind === 'node') {
    const r = await spawnSuite(runner.args, { cwd: wt, timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER })
    assertSpawnUsable(label, r, TIMEOUT_MS)
    return r.status === 0
  }
  const r = spawnSync('pnpm', ['--filter', runner.name, 'exec', 'vitest', 'run', runner.rel], {
    cwd: wt,
    encoding: 'utf8',
    timeout: TIMEOUT_MS,
    maxBuffer: MAX_BUFFER,
  })
  assertSpawnUsable(label, r, TIMEOUT_MS)
  return r.status === 0
}

async function gradeRow(wt, row, baselines, root) {
  const id = `${row.test} ${row.target}`
  const tp = packageOf(root, row.test)
  if (tp !== packageOf(root, row.target)) {
    throw new Error('target and test are in different workspace packages')
  }
  const runner = runnerFor(wt, row.test, tp)
  if (!baselines.has(row.test)) baselines.set(row.test, runGreen(wt, runner, `${id} baseline`))
  let baseGreen
  try {
    baseGreen = await baselines.get(row.test)
  } catch (err) {
    throw new Error(`baseline run failed: ${err.message}`)
  }
  if (!baseGreen) throw new Error('baseline red: the suite fails unmutated')
  const file = path.join(wt, row.target)
  const original = readFileSync(file, 'utf8')
  assertSingleOccurrence(original, row.find, id)
  writeFileSync(
    file,
    original.replace(row.find, () => row.replace),
    'utf8',
  )
  let green
  try {
    green = await runGreen(wt, runner, id)
  } finally {
    writeFileSync(file, original, 'utf8')
  }
  if (readFileSync(file, 'utf8') !== original) throw new Error('restore verification failed')
  const wentRed = !green
  if (wentRed === (row.claim === 'red')) return `claim ${row.claim} held`
  return { mismatch: `claimed ${row.claim}, suite went ${wentRed ? 'red' : 'green'}` }
}

export async function main(args) {
  const i = args.indexOf('--from-report')
  if (i < 0 || !args[i + 1]) {
    console.log('FAULT - - usage: --from-report <file>')
    return 2
  }
  let rows
  try {
    rows = parseRows(readFileSync(args[i + 1], 'utf8'))
  } catch (err) {
    console.log(`FAULT - - ${err.message}`)
    return 2
  }
  const root = git(['rev-parse', '--show-toplevel'], process.cwd()).trim()
  const holder = mkdtempSync(path.join(tmpdir(), 'replay-wt-'))
  const wt = path.join(holder, 'wt')
  let prepared = false
  const counts = { OK: 0, MISMATCH: 0, FAULT: 0 }
  const say = (kind, row, reason) => {
    counts[kind]++
    console.log(`${kind} ${row.test} ${row.target} ${reason}`)
  }
  try {
    prepareScratch(root, wt, 'HEAD')
    prepared = true
    copyDirty(root, wt)
    linkModules(root, wt)
    const baselines = new Map()
    for (const row of rows) {
      try {
        const res = await gradeRow(wt, row, baselines, root)
        if (typeof res === 'string') say('OK', row, res)
        else say('MISMATCH', row, res.mismatch)
      } catch (err) {
        say('FAULT', row, err.message.split('\n')[0])
      }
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

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = await main(process.argv.slice(2))
}
