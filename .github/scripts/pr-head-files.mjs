#!/usr/bin/env node

// Puts the changes of a PR on disk for the CI reviewer (claude-review.yml, Decision 89), whose
// checkout is the PR's base and whose step has no Bash or git. Each patch from GitHub's diff API goes to
// `.pr-head/files/<n>.patch`. A file with no `patch` (large diff, binary) that is not removed gets
// its head-commit copy in `.pr-head/files/<n>`. Copies take a sequence number, never the PR's
// path: a PR-named `CLAUDE.md` or `.claude/` would load as reviewer instructions.
// `.pr-head/INDEX.txt` names every listed file; its last line, `complete`, marks a finished run.
//
// Usage: GH_TOKEN=<token> REPO=<owner/repo> PR_NUMBER=<n> HEAD_SHA=<sha> \
//          node .github/scripts/pr-head-files.mjs
// Exit:  0 = ran to completion — a failed head-copy request is recorded in INDEX.txt, not fatal
//        1 = the files list could not be fetched, or a patch copy or INDEX.txt not written

import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { argv, env, exit } from 'node:process'
import { pathToFileURL } from 'node:url'

const OUT_DIR = '.pr-head'
const FILES_DIR = join(OUT_DIR, 'files')
const INDEX = join(OUT_DIR, 'INDEX.txt')
const PER_PAGE = 100
const MAX_FILES = 3000 // GitHub's own cap on the PR files-list endpoint
const TIMEOUT_MS = 60_000

// ---------------------------------------------------------------- pure

// A removed file has no head copy to fetch.
const needsHeadCopy = (f) => f.status !== 'removed' && !f.patch

/** null when `p` is safe to join under OUT_DIR; otherwise the rejection reason. */
export function safePath(p) {
  if (p.startsWith('/')) return 'absolute path'
  if (p.split('/').includes('..')) return '.. path segment'
  if (p.startsWith('.git/')) return '.git/ path'
  return null
}

/** The INDEX.txt line of a head copy, from {path, fetched, file?, reason?, previous?}. Paths are JSON strings, so none can forge a line or a field. */
export function indexLine(r) {
  const path = JSON.stringify(r.path)
  const from = r.previous ? ` (from ${JSON.stringify(r.previous)})` : ''
  return r.fetched
    ? `fetched ${path} → ${r.file}${from}`
    : `not-fetched ${path} — ${r.reason}${from}`
}

/** The INDEX.txt line of a file that has a patch copy. */
function patchLine(f, copy) {
  const from = f.previous_filename ? ` from ${JSON.stringify(f.previous_filename)}` : ''
  return `patch ${JSON.stringify(f.filename)} (${f.status}${from}) → ${copy}`
}

// ---------------------------------------------------------------- I/O

async function listFiles({ repo, pr, token }) {
  const files = []
  for (let page = 1; page <= MAX_FILES / PER_PAGE; page++) {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/pulls/${pr}/files?per_page=${PER_PAGE}&page=${page}`,
      {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    )
    if (!res.ok) throw new Error(`pulls/files page ${page} failed: ${res.status}`)
    const batch = await res.json()
    files.push(...batch)
    if (batch.length < PER_PAGE) return { files, truncated: false }
  }
  return { files, truncated: true }
}

async function fetchHeadCopy({ repo, path, ref, token, file }) {
  const res = await fetch(
    `https://api.github.com/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${ref}`,
    {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github.raw' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  )
  if (!res.ok) return { path, fetched: false, reason: `http ${res.status}` }
  if ((res.headers.get('content-type') ?? '').includes('application/json')) {
    return { path, fetched: false, reason: 'not a plain file (submodule or directory)' }
  }
  await writeFile(file, Buffer.from(await res.arrayBuffer()))
  return { path, fetched: true, file }
}

async function tryFetch(opts) {
  try {
    return await fetchHeadCopy(opts)
  } catch (err) {
    return { path: opts.path, fetched: false, reason: `error: ${err.message}` }
  }
}

const appendLine = (line) => appendFile(INDEX, `${line}\n`)

/** Writes the patch copies and the lines that need no request: `patch` and `deleted`. */
async function writeListed(files) {
  let n = 0
  for (const f of files) {
    if (f.patch) {
      const copy = join(FILES_DIR, `${++n}.patch`)
      await writeFile(copy, f.patch)
      await appendLine(patchLine(f, copy))
    } else if (f.status === 'removed') {
      await appendLine(`deleted ${JSON.stringify(f.filename)}`)
    }
  }
}

/** Fetches each head copy in turn and writes its line as it lands. */
async function fetchAll(files, opts) {
  for (const [i, { filename: path, previous_filename: previous }] of files.entries()) {
    const reason = safePath(path)
    const file = join(FILES_DIR, String(i + 1))
    const result = reason
      ? { path, fetched: false, reason }
      : await tryFetch({ ...opts, path, file })
    await appendLine(indexLine({ ...result, previous }))
  }
}

/** INDEX.txt grows one line per file, so a step killed mid-run keeps every finished entry. */
export async function main() {
  const { GH_TOKEN: token, REPO: repo, PR_NUMBER: pr, HEAD_SHA: ref } = env
  const { files, truncated } = await listFiles({ repo, pr, token })
  await mkdir(FILES_DIR, { recursive: true })
  await writeFile(INDEX, truncated ? 'truncated\n' : '')
  await writeListed(files)
  await fetchAll(files.filter(needsHeadCopy), { repo, ref, token })
  await appendLine('complete')
}

if (argv[1] && import.meta.url === pathToFileURL(argv[1]).href) {
  main().catch((err) => {
    console.error(`✖ pr-head-files: ${err.message}`)
    exit(1)
  })
}
