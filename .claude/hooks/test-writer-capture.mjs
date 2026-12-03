#!/usr/bin/env node
// test-writer-capture.mjs — SubagentStop hook (matcher `test-writer`). Never blocks: always exits 0.
// Records the test-writer's hand-back report plus a snapshot commit of the tree it saw in
// `<state root>/.claude/test-writer-reports/<reviewed commit>.json`; check-test-writer-replay.mjs replays it
// at commit and push. A hook that cannot find a report records `error`; the check warns and passes.
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const ENV = process.env

function git(cwd, args, env = ENV) {
  const r = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: 30_000,
    maxBuffer: 64 * 1024 * 1024,
    env,
  })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr || r.error?.message}`)
  return r.stdout
}

/** Error text of the placeholder record written before the capture finishes. */
export const PLACEHOLDER_ERROR = 'capture incomplete'

/** Directory holding `.claude/` state: REVIEW_GATE_ROOT, else the parent of git's common dir. */
export function stateRoot(cwd) {
  if (ENV.REVIEW_GATE_ROOT) return path.resolve(ENV.REVIEW_GATE_ROOT)
  const common = git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim()
  return path.dirname(common)
}

/** Capture file for the reviewed commit `head` under `root` (shared by every worktree of the repo). */
export function captureFile(root, head) {
  return path.join(root, '.claude', 'test-writer-reports', `${head}.json`)
}

/** Last SubagentHandback `input.message` in a JSONL transcript, read from the end; else null. */
function handbackFrom(transcriptPath) {
  const lines = readFileSync(transcriptPath, 'utf8').split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].trim()) continue
    let entry
    try {
      entry = JSON.parse(lines[i])
    } catch {
      continue
    }
    const content = entry?.message?.content ?? entry?.content
    if (!Array.isArray(content)) continue
    for (let j = content.length - 1; j >= 0; j--) {
      const c = content[j]
      if (c?.type === 'tool_use' && c.name === 'SubagentHandback') {
        if (typeof c.input?.message === 'string') return c.input.message
      }
    }
  }
  return null
}

function findMessage(input) {
  if (typeof input.agent_transcript_path === 'string') {
    try {
      const m = handbackFrom(input.agent_transcript_path)
      if (m !== null) return m
    } catch {
      // fall through to last_assistant_message
    }
  }
  const last = input.last_assistant_message
  if (typeof last === 'string') return last
  throw new Error('no SubagentHandback report and no last_assistant_message')
}

/** Snapshot commit (parent HEAD) of the working tree, built on a copy of the index. */
function snapshot(toplevel) {
  const dir = mkdtempSync(path.join(tmpdir(), 'twc-snap-'))
  try {
    const idxSrc = path.resolve(
      toplevel,
      git(toplevel, ['rev-parse', '--git-path', 'index']).trim(),
    )
    const idx = path.join(dir, 'index')
    if (existsSync(idxSrc)) copyFileSync(idxSrc, idx)
    const env = { ...ENV }
    for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k]
    Object.assign(env, {
      GIT_INDEX_FILE: idx,
      GIT_AUTHOR_NAME: 'test-writer-capture',
      GIT_AUTHOR_EMAIL: 'test-writer-capture@localhost',
      GIT_COMMITTER_NAME: 'test-writer-capture',
      GIT_COMMITTER_EMAIL: 'test-writer-capture@localhost',
    })
    git(toplevel, ['add', '-A'], env)
    const tree = git(toplevel, ['write-tree'], env).trim()
    return git(
      toplevel,
      ['commit-tree', tree, '-p', 'HEAD', '-m', 'test-writer-snapshot'],
      env,
    ).trim()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Write `<file>.tmp-<pid>`, then rename over `file`: a kill never leaves a half-written capture. */
function writeAtomic(file, record) {
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, JSON.stringify(record))
  renameSync(tmp, file)
}

/** Remove `*.tmp-*` files older than an hour (a hook killed between write and rename). */
function sweepTmp(dir) {
  for (const f of readdirSync(dir)) {
    if (!f.includes('.tmp-')) continue
    try {
      const p = path.join(dir, f)
      if (Date.now() - statSync(p).mtimeMs > 3600_000) rmSync(p, { force: true })
    } catch {
      // raced with another hook
    }
  }
}

/** True when `old` is an ancestor of `head` (git exit 0 in `cwd`); any other outcome is false. */
function isAncestor(cwd, old, head) {
  const r = spawnSync('git', ['merge-base', '--is-ancestor', old, head], {
    cwd,
    timeout: 10_000,
    stdio: 'ignore',
  })
  return !r.error && r.status === 0
}

/**
 * After a complete capture: remove older captures whose head is an ancestor of `record.head`, taken in
 * the same named branch, or, when both are detached, in the same checkout (toplevel). Placeholders younger than 10 min,
 * unparseable files and anything a git probe cannot confirm stay.
 */
function sweepSuperseded(dir, file, record) {
  const mine = statSync(file).mtimeMs
  for (const f of readdirSync(dir)) {
    if (!/^[0-9a-f]{40,64}\.json$/.test(f)) continue
    const p = path.join(dir, f)
    try {
      if (p === file) continue
      const mtime = statSync(p).mtimeMs
      if (mtime >= mine) continue
      const old = JSON.parse(readFileSync(p, 'utf8'))
      if (old.error === PLACEHOLDER_ERROR && Date.now() - mtime < 600_000) continue
      const sameBranch =
        typeof old.branch === 'string' && typeof record.branch === 'string'
          ? old.branch === record.branch
          : old.branch == null && record.branch == null && old.toplevel === record.toplevel
      if (!sameBranch) continue
      if (!isAncestor(record.toplevel, f.slice(0, -'.json'.length), record.head)) continue
      rmSync(p, { force: true })
    } catch {
      // unreadable or raced: leave it
    }
  }
}

function main() {
  let input = null
  let parseError = null
  try {
    input = JSON.parse(readFileSync(0, 'utf8'))
  } catch (err) {
    parseError = `unparseable stdin: ${err.message}`
  }
  if (input && input.agent_type !== 'test-writer') return
  const cwd = (input && typeof input.cwd === 'string' && input.cwd) || process.cwd()
  const toplevel = git(cwd, ['rev-parse', '--show-toplevel']).trim()
  const head = git(toplevel, ['rev-parse', 'HEAD']).trim()
  const file = captureFile(stateRoot(cwd), head)
  let branch = null
  try {
    branch = git(toplevel, ['symbolic-ref', '-q', '--short', 'HEAD']).trim() || null
  } catch {
    // detached HEAD
  }
  const record = {
    head,
    toplevel,
    branch,
    agent_id: typeof input?.agent_id === 'string' ? input.agent_id : '',
  }
  mkdirSync(path.dirname(file), { recursive: true })
  sweepTmp(path.dirname(file))
  writeAtomic(file, {
    head,
    toplevel,
    branch,
    agent_id: record.agent_id,
    error: PLACEHOLDER_ERROR,
  })
  try {
    if (parseError) throw new Error(parseError)
    record.message = findMessage(input)
    record.ref = snapshot(toplevel)
  } catch (err) {
    record.error = String(err?.message ?? err)
    delete record.message
    delete record.ref
  }
  writeAtomic(file, record)
  if (typeof record.message === 'string' && typeof record.ref === 'string') {
    try {
      sweepSuperseded(path.dirname(file), file, record)
    } catch {
      // the hook always exits 0
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main()
  } catch {
    // never blocks
  }
  process.exitCode = 0
}
