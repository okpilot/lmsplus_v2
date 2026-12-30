// Changed-line ranges of TS files in the mutation scope, as Stryker `--mutate` entries.
// CLI: node mutation-ranges.mjs <pkg> <base>   (pkg: apps/web | packages/db)

import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const GLOB_META = /[[\]()*?{}!]/
const DB_EXCLUDED = /^src\/(types\.ts|database\.ts|test-helpers\.ts|__integration__\/)/
const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/

function inWebScope(rel) {
  return (
    rel === 'proxy.ts' ||
    rel.startsWith('app/app/quiz/actions/') ||
    rel.startsWith('app/auth/') ||
    (rel.startsWith('app/') && rel.endsWith('/route.ts'))
  )
}

function inScope(pkg, rel) {
  return inScopeIgnoringGlob(pkg, rel) && !GLOB_META.test(rel)
}

function inScopeIgnoringGlob(pkg, rel) {
  if (!rel.endsWith('.ts') || rel.endsWith('.test.ts') || rel.endsWith('.d.ts')) return false
  if (pkg === 'apps/web') return inWebScope(rel)
  if (pkg === 'packages/db') return rel.startsWith('src/') && !DB_EXCLUDED.test(rel)
  return false
}

function newPath(line, pkg) {
  const path = line.slice(4).trim()
  if (path === '/dev/null' || !path.startsWith('b/')) return null
  const full = path.slice(2)
  return full.startsWith(`${pkg}/`) ? full.slice(pkg.length + 1) : null
}

function parseHunk(header) {
  const m = HUNK.exec(header)
  if (!m) return null
  const start = Number(m[1])
  const newCount = m[2] === undefined ? 1 : Number(m[2])
  return { start, newCount }
}

export function skippedPaths(diffText, pkg) {
  const out = new Set()
  let prev = ''
  for (const line of diffText.split('\n')) {
    if (line.startsWith('+++ ') && prev.startsWith('--- ')) {
      const rel = newPath(line, pkg)
      if (rel !== null && GLOB_META.test(rel) && inScopeIgnoringGlob(pkg, rel)) out.add(rel)
    }
    prev = line
  }
  return [...out].sort()
}

export function changedRanges(diffText, pkg) {
  const out = []
  let file = null
  let prev = ''
  for (const line of diffText.split('\n')) {
    const isHeader = line.startsWith('+++ ') && prev.startsWith('--- ')
    prev = line
    if (isHeader) {
      const rel = newPath(line, pkg)
      file = rel !== null && inScope(pkg, rel) ? rel : null
    } else if (line.startsWith('@@')) {
      const h = parseHunk(line)
      if (!h) continue
      if (file !== null && h.newCount > 0) {
        out.push({ file, start: h.start, end: h.start + h.newCount - 1 })
      }
    }
  }
  out.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.start - b.start))
  return out.map((r) => `${r.file}:${r.start}-${r.end}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [pkg, base] = process.argv.slice(2)
  const diff = execFileSync('git', ['diff', '-U0', '--no-color', `${base}...HEAD`], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
  for (const path of skippedPaths(diff, pkg)) {
    process.stderr.write(`::warning::not mutated (glob metacharacter in path): ${path}\n`)
  }
  process.stdout.write(`${changedRanges(diff, pkg).join(',')}\n`)
}
