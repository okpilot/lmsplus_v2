#!/usr/bin/env node

// Mechanical guard for weak-only unit tests. One rule, TypeScript API (no type info).
//
//   W1 weak-only  an `it`/`test` (incl. `.each`, `.only`, `.skip`, `.concurrent`) whose assertions
//                 are ALL weak: toBeDefined, toBeTruthy, toBeFalsy, `.not.toBeNull`,
//                 `.not.toBeUndefined`, or a no-arg toHaveBeenCalled / toBeCalled (also under
//                 .resolves/.rejects). Any other matcher, `expect.assertions`, an `assert*` /
//                 `expect*` helper call or `expectTypeOf` counts strong. A test with no assertion
//                 is not a finding. Baselined (grandfathered rows).
//
// Usage:  node .claude/hooks/check-weak-assertions.mjs --staged <files...>   (pre-commit)
//         node .claude/hooks/check-weak-assertions.mjs --all                  (CI; tracked files)
//         node .claude/hooks/check-weak-assertions.mjs --update-baseline      (human only)
// Exit:   0 clean | 1 finding or stale baseline row | 2 could not run
// Scope:  tracked *.test.ts(x); skips apps/web/e2e/, .claude/worktrees/, node_modules/.
// Known limits: a strong assertion inside a shared helper not named assert*/expect* is invisible, so
// that test is flagged; a weak matcher inside a nested callback counts like any other assertion; a
// test whose callback is not an inline function is skipped; a title that is not a literal is keyed
// by its source text; occurrence index drifts when same-titled tests are reordered or removed;
// `.not.toBeDefined()` and `.not.toBeTruthy()` count weak; `.not.toHaveBeenCalled()` counts strong;
// `assert.<m>` counts strong except `assert.ok`; bare `assert(x)` counts strong (helper name);
// baseline key embeds the path: a rename counts as growth.
// Baseline `.claude/weak-assertion-baseline.json`, key `W1:<path>@<sha16 of trimmed title>#<n>`
// (n = index among same-titled tests in the file). Enforcement never writes it; staged mode skips
// the stale-row check.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const BASELINE = '.claude/weak-assertion-baseline.json'
const FLAGS = new Set(['--all', '--staged', '--update-baseline'])
const TEST_FNS = new Set(['it', 'test'])
const ALWAYS_WEAK = new Set(['toBeDefined', 'toBeTruthy', 'toBeFalsy'])
const WEAK_WHEN_NOT = new Set(['toBeNull', 'toBeUndefined'])
const CALLED = /^(toHaveBeenCalled|toBeCalled)(Times)?$/
const HELPER = /^(assert|expect)/

// A linked worktree has no node_modules: fall back to the main checkout's typescript.
async function loadTypescript() {
  try {
    return (await import('typescript')).default
  } catch (first) {
    try {
      const here = dirname(fileURLToPath(import.meta.url))
      const common = execFileSync(
        'git',
        ['rev-parse', '--path-format=absolute', '--git-common-dir'],
        { cwd: here, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      ).trim()
      return createRequire(join(dirname(common), 'package.json'))('typescript')
    } catch {
      console.error(
        `✖ weak-assertions: cannot import 'typescript' (${first.message}). Run pnpm install.`,
      )
      process.exit(2)
    }
  }
}
const ts = await loadTypescript()

const inScope = (p) =>
  /\.test\.tsx?$/.test(p) &&
  !/(?:^|\/)node_modules\//.test(p) &&
  !p.startsWith('.claude/worktrees/') &&
  !p.startsWith('apps/web/e2e/')

const MSG = (loc, title) =>
  `W1 weak-only: ${loc} "${title}" asserts only weak matchers (toBeDefined/toBeTruthy/toBeFalsy/.not.toBeNull/.not.toBeUndefined/no-arg toHaveBeenCalled). Assert the value (toEqual, toBe) or toHaveBeenCalledWith(...). The baseline only shrinks.`

// ---------------------------------------------------------------- AST helpers

const isFn = (n) => ts.isFunctionExpression(n) || ts.isArrowFunction(n)

/** Root identifier name of a callee like it, it.only, it.only.each(...), test.concurrent. */
function testRoot(expr) {
  let cur = expr
  for (;;) {
    if (ts.isCallExpression(cur)) cur = cur.expression
    else if (ts.isPropertyAccessExpression(cur)) cur = cur.expression
    else if (ts.isTaggedTemplateExpression(cur)) cur = cur.tag
    else break
  }
  return ts.isIdentifier(cur) && TEST_FNS.has(cur.text) ? cur.text : null
}

function titleOf(call) {
  const a = call.arguments[0]
  if (!a) return ''
  if (ts.isStringLiteralLike(a)) return a.text.trim()
  return a.getText().trim()
}

/** For an `expect(...)`-rooted matcher call: { matcher, negated, args } or null. */
function matcherOf(call) {
  const pa = call.expression
  if (!ts.isPropertyAccessExpression(pa)) return null
  let negated = false
  let cur = pa.expression
  while (ts.isPropertyAccessExpression(cur)) {
    if (cur.name.text === 'not') negated = !negated
    cur = cur.expression
  }
  if (!ts.isCallExpression(cur)) return null
  const callee = cur.expression
  const root = ts.isPropertyAccessExpression(callee) ? callee.expression : callee
  if (!ts.isIdentifier(root) || root.text !== 'expect') return null
  return { matcher: pa.name.text, negated, args: call.arguments }
}

/** Root identifier text of a property chain like assert.strict.equal, else null. */
function rootIdent(e) {
  let cur = e
  while (ts.isPropertyAccessExpression(cur)) cur = cur.expression
  return ts.isIdentifier(cur) ? cur.text : null
}

const calleeName = (c) =>
  ts.isIdentifier(c.expression)
    ? c.expression.text
    : ts.isPropertyAccessExpression(c.expression)
      ? c.expression.name.text
      : null

/** 'weak' | 'strong' | null for one call expression. */
function classify(call) {
  const m = matcherOf(call)
  if (m) {
    if (ALWAYS_WEAK.has(m.matcher)) return 'weak'
    if (m.negated && WEAK_WHEN_NOT.has(m.matcher)) return 'weak'
    if (CALLED.test(m.matcher) && !m.negated && m.args.length === 0) return 'weak'
    return 'strong'
  }
  const name = calleeName(call)
  if (!name) return null
  const e = call.expression
  if (ts.isPropertyAccessExpression(e) && e.name.text !== 'ok' && rootIdent(e) === 'assert')
    return 'strong'
  if (
    ts.isPropertyAccessExpression(e) &&
    ts.isIdentifier(e.expression) &&
    e.expression.text === 'expect'
  )
    return name === 'assertions' || name === 'hasAssertions' ? 'strong' : null
  if (HELPER.test(name) && name !== 'expect') return 'strong'
  return null
}

function isWeakOnly(fn) {
  let weak = 0
  let strong = 0
  const visit = (n) => {
    if (ts.isCallExpression(n)) {
      const k = classify(n)
      if (k === 'weak') weak++
      else if (k === 'strong') strong++
    }
    ts.forEachChild(n, visit)
  }
  visit(fn.body)
  return weak > 0 && strong === 0
}

// ---------------------------------------------------------------- analysis

const sha16 = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16)

function analyze(rel, text) {
  const sf = ts.createSourceFile(
    rel,
    text,
    ts.ScriptTarget.Latest,
    true,
    rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
  const lines = text.split('\n')
  const seen = new Map()
  const found = []
  const visit = (n) => {
    if (ts.isCallExpression(n) && testRoot(n.expression)) {
      const fn = [...n.arguments].reverse().find((a) => isFn(a))
      if (fn && ts.isCallExpression(n)) {
        const title = titleOf(n)
        const base = `W1:${rel}@${sha16(title)}`
        const idx = seen.get(base) ?? 0
        seen.set(base, idx + 1)
        if (fn.body && isWeakOnly(fn)) {
          const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1
          found.push({
            key: `${base}#${idx}`,
            path: rel,
            line,
            title,
            text: (lines[line - 1] ?? '').trim(),
          })
        }
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return found
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 })
}

/** True only when git reports the path is not in the index (exit 1); any other failure is a fault. */
function absentFromIndex(p) {
  try {
    execFileSync('git', ['ls-files', '--error-unmatch', '--', p], { stdio: 'ignore' })
    return false
  } catch (e) {
    return e.status === 1
  }
}

function scan(paths, staged) {
  const all = []
  for (const p of paths) {
    if (!inScope(p) || (!staged && !existsSync(p))) continue
    let text
    if (staged) {
      try {
        text = git(['show', `:${p}`])
      } catch (e) {
        if (absentFromIndex(p)) continue
        console.error(`✖ weak-assertions: cannot read ${p} from the index (${e.message})`)
        process.exit(2)
      }
    } else text = readFileSync(p, 'utf8')
    all.push(...analyze(p, text))
  }
  return all
}

function readBaseline(staged) {
  let raw
  if (staged) {
    if (absentFromIndex(BASELINE)) return {}
    try {
      raw = git(['show', `:${BASELINE}`])
    } catch (e) {
      console.error(`✖ weak-assertions: cannot read ${BASELINE} from the index (${e.message})`)
      process.exit(2)
    }
  } else if (existsSync(BASELINE)) raw = readFileSync(BASELINE, 'utf8')
  else return {}
  try {
    const j = JSON.parse(raw)
    if (j === null || typeof j !== 'object' || Array.isArray(j)) throw new Error('not an object')
    return j
  } catch (e) {
    console.error(`✖ weak-assertions: cannot read ${BASELINE} (${e.message})`)
    process.exit(2)
  }
}

/** Baseline at the merge-base with origin/master: null = unknown or absent (skip), else its rows. */
function mergeBaseBaseline() {
  const fail = (why) => {
    if (process.env.CI) {
      console.error(`✖ weak-assertions: cannot read the merge-base baseline (${why})`)
      process.exit(2)
    }
    return null
  }
  let mb
  let listed
  try {
    let head = 'HEAD'
    try {
      git(['rev-parse', '--verify', 'HEAD'])
    } catch {
      head = 'origin/master' // unborn HEAD: nothing committed past the base
    }
    mb = git(['merge-base', 'origin/master', head]).trim()
    listed = git(['ls-tree', mb, '--', BASELINE])
  } catch (e) {
    return fail(e.message)
  }
  if (!listed.trim()) return null
  try {
    const j = JSON.parse(git(['show', `${mb}:${BASELINE}`]))
    if (j === null || typeof j !== 'object' || Array.isArray(j)) throw new Error('not an object')
    return j
  } catch (e) {
    console.error(`✖ weak-assertions: cannot read ${BASELINE} at the merge-base (${e.message})`)
    process.exit(2)
  }
}

function main() {
  const args = process.argv.slice(2)
  const flags = args.filter((a) => a.startsWith('--'))
  const bad = flags.filter((f) => !FLAGS.has(f))
  if (bad.length || flags.length !== 1) {
    console.error(
      `✖ weak-assertions: usage: --staged <files...> | --all | --update-baseline (got ${args.join(' ') || 'nothing'})`,
    )
    process.exit(2)
  }
  const mode = flags[0]
  try {
    process.chdir(git(['rev-parse', '--show-toplevel']).trim())
  } catch (e) {
    console.error(`✖ weak-assertions: cannot resolve the repo root (${e.message})`)
    process.exit(2)
  }
  let paths
  if (mode === '--staged')
    paths = args.filter((a) => !a.startsWith('--')).map((p) => p.replace(/^\.\//, ''))
  else {
    try {
      paths = git(['ls-files', '-z']).split('\0').filter(Boolean)
    } catch (e) {
      console.error(`✖ weak-assertions: git ls-files failed (${e.message})`)
      process.exit(2)
    }
  }
  const findings = scan(paths, mode === '--staged')

  if (mode === '--update-baseline') {
    const rows = {}
    for (const f of findings) rows[f.key] = f.text.slice(0, 120)
    const out = {
      _: 'W1 weak-only tests, grandfathered. SHRINK-ONLY: enforced by .claude/hooks/check-weak-assertions.mjs, whose enforcement path never writes this file. Regenerate with --update-baseline and REVIEW THE DIFF.',
      ...rows,
    }
    mkdirSync('.claude', { recursive: true })
    writeFileSync(BASELINE, `${JSON.stringify(out, null, 2)}\n`)
    console.error(`[weak-assertions] baseline written: ${Object.keys(rows).length} W1 rows`)
    return 0
  }

  const baseline = readBaseline(mode === '--staged')
  const live = new Set(findings.map((f) => f.key))
  const fresh = findings.filter((f) => baseline[f.key] === undefined)
  const stale =
    mode === '--all' ? Object.keys(baseline).filter((k) => k !== '_' && !live.has(k)) : []
  const base = mode === '--all' ? mergeBaseBaseline() : null
  const grown = base ? Object.keys(baseline).filter((k) => k !== '_' && base[k] === undefined) : []
  if (grown.length)
    console.error(
      `✖ weak-assertions: baseline grew by ${grown.length} row(s) vs the merge-base: ${grown.join(', ')}. The baseline is shrink-only; fix the finding.`,
    )
  for (const f of fresh) console.error(`✖ ${MSG(`${f.path}:${f.line}`, f.title)}`)
  if (stale.length) {
    console.error(`✖ weak-assertions: ${stale.length} stale baseline row(s) — re-record:`)
    for (const k of stale) console.error(`  ${k}`)
    console.error('      node .claude/hooks/check-weak-assertions.mjs --update-baseline')
  }
  console.error(
    `[weak-assertions] ${mode}: W1 ${findings.length} (${findings.length - fresh.length} baselined), stale ${stale.length}`,
  )
  return fresh.length || stale.length || grown.length ? 1 : 0
}

process.exit(main())
// Check-id: CHK-TEST-02 — Blocks tests whose assertions are too weak to fail
