#!/usr/bin/env node
// Asserts .claude/pipeline.json against the repo it describes.
// Adding a key to pipeline.json without an assertion here is the defect this file
// removes; the closed-key checks below enforce that mechanically.
// Why each check exists: git history of docs/decisions.md (Decision 62, #1268).
//
// Run:  node .claude/pipeline.test.mjs [root]
import './hooks/git-env.testkit.mjs'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { declaresUseServer } from './hooks/check-file-size-guard.mjs'

const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const ROOT = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..')
const spec = JSON.parse(readFileSync(join(ROOT, '.claude/pipeline.json'), 'utf8'))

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

function frontmatter(name) {
  const lines = readFileSync(join(ROOT, `.claude/agents/${name}.md`), 'utf8').split('\n')
  if (lines[0].trim() !== '---') return null
  const end = lines.indexOf('---', 1)
  if (end === -1) return null
  const block = lines.slice(1, end)
  const KEY = /^[A-Za-z_][A-Za-z0-9_-]*\s*:/
  if (!block.every((l) => l.trim() === '' || KEY.test(l))) return null
  return Object.fromEntries(
    block
      .filter((l) => l.includes(':'))
      .map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]),
  )
}

const onDisk = readdirSync(join(ROOT, '.claude/agents'))
  .filter((f) => f.endsWith('.md'))
  .map((f) => f.replace(/\.md$/, ''))
const inSpec = Object.keys(spec.agents)

for (const n of inSpec)
  if (!onDisk.includes(n)) fail(`declared in pipeline.json, no definition file: ${n}`)
for (const n of onDisk)
  if (!inSpec.includes(n)) fail(`definition file exists, undeclared in pipeline.json: ${n}`)
if (onDisk.length === inSpec.length && inSpec.every((n) => onDisk.includes(n)))
  pass(`agent set is closed in both directions (${inSpec.length})`)

for (const [name, want] of Object.entries(spec.agents)) {
  if (!onDisk.includes(name)) continue
  const fm = frontmatter(name)
  if (!fm) {
    fail(`${name}: frontmatter is not a closed block of key: value lines`)
    continue
  }

  const wantModel = spec.models[want.model]
  if (!wantModel) {
    fail(`${name}: unknown model alias "${want.model}"`)
    continue
  }
  fm.model === wantModel
    ? pass(`${name}: model ${wantModel}`)
    : fail(`${name}: model "${fm.model}" != "${wantModel}"`)

  // Exact-string, deliberately: one canonical spelling, so reordering fails too.
  const wantTools = [
    ...spec.baseTools,
    ...(want.write ? spec.writeTools : []),
    ...(want.skill ? spec.skillTools : []),
  ].join(', ')
  fm.tools === wantTools
    ? pass(`${name}: tool grant matches the spec`)
    : fail(`${name}: tools "${fm.tools}" != "${wantTools}"`)
}

const FRONTMATTER_KEYS = ['name', 'description', 'model', 'tools']
for (const name of onDisk) {
  const fm = frontmatter(name)
  if (!fm) continue
  const stray = Object.keys(fm).filter((k) => !FRONTMATTER_KEYS.includes(k))
  stray.length === 0
    ? pass(`${name}: no unchecked keys in its frontmatter`)
    : fail(`${name}: unchecked frontmatter key(s): ${stray.join(', ')}`)
}

const CORE = Object.entries(spec.agents)
  .filter(([, a]) => a.role === 'gate-round')
  .map(([n]) => n)
  .sort()
const EXPECTED_CORE = ['code-review-skill', 'doc-updater', 'test-writer']
JSON.stringify(CORE) === JSON.stringify(EXPECTED_CORE)
  ? pass(`gate-round is exactly: ${CORE.join(', ')} (${CORE.length})`)
  : fail(`gate-round is [${CORE.join(', ')}], expected [${EXPECTED_CORE.join(', ')}]`)

const EXPECTED_ROLES = {
  'doc-updater': 'gate-round',
  'test-writer': 'gate-round',
  'code-review-skill': 'gate-round',
  'red-team': 'conditional',
  'plan-critic': 'pre-execution',
  'security-auditor': 'pre-push',
  'test-author': 'tests-first',
}
const DECLARED_AGENTS = Object.keys(spec.agents).sort()
const EXPECTED_AGENTS = Object.keys(EXPECTED_ROLES).sort()
JSON.stringify(DECLARED_AGENTS) === JSON.stringify(EXPECTED_AGENTS)
  ? pass(
      `agent set is exactly the expected ${EXPECTED_AGENTS.length}: ${EXPECTED_AGENTS.join(', ')}`,
    )
  : fail(`agent set is [${DECLARED_AGENTS.join(', ')}], expected [${EXPECTED_AGENTS.join(', ')}]`)

for (const [n, a] of Object.entries(spec.agents)) {
  a.role === EXPECTED_ROLES[n]
    ? pass(`${n}: role ${a.role}`)
    : fail(`${n}: role "${a.role}" != expected "${EXPECTED_ROLES[n] ?? '(unknown agent)'}"`)
}

const lefthook = readFileSync(join(ROOT, 'lefthook.yml'), 'utf8')
function sectionOf(stage) {
  const idx = lefthook.indexOf(`\n${stage}:`)
  if (idx === -1) return null
  const after = lefthook.slice(idx + 1)
  const bodyStart = after.indexOf('\n') + 1
  const nextTopKey = after.slice(bodyStart).search(/^[A-Za-z_][\w-]*:/m)
  return nextTopKey === -1 ? after : after.slice(0, bodyStart + nextTopKey)
}

function stageCommands(stage) {
  const block = sectionOf(stage)
  if (block === null) return null
  return [...block.matchAll(/^ {4}([A-Za-z_][\w-]*):\s*$/gm)].map((m) => m[1])
}

for (const [stage, expected] of Object.entries(spec.hooks)) {
  const actual = stageCommands(stage)
  if (actual === null) {
    fail(`lefthook.yml has no ${stage}: block`)
    continue
  }
  JSON.stringify([...actual].sort()) === JSON.stringify([...expected].sort())
    ? pass(`lefthook.yml ${stage}: runs exactly ${[...expected].sort().join(', ')}`)
    : fail(
        `lefthook.yml ${stage}: runs [${actual.join(', ')}], spec declares [${expected.join(', ')}]`,
      )
}

const prePushCommands = stageCommands('pre-push') ?? []

// The stage set is DERIVED from lefthook.yml — a top-level key whose block declares
// `commands:` is a stage — and compared both ways, so a stage dropped from the spec
// stops being checked LOUDLY rather than silently.
const lefthookStages = [...lefthook.matchAll(/^([A-Za-z_][\w-]*):(?:\s*#.*)?$/gm)]
  .map((m) => m[1])
  .filter((k) => sectionOf(k) !== null && /^ {2}commands:\s*$/m.test(sectionOf(k)))
  .sort()
const declaredStages = Object.keys(spec.hooks).sort()
JSON.stringify(lefthookStages) === JSON.stringify(declaredStages)
  ? pass(`spec.hooks covers every lefthook.yml stage: ${lefthookStages.join(', ')}`)
  : fail(
      `lefthook.yml stages [${lefthookStages.join(', ')}] != spec.hooks [${declaredStages.join(', ')}]`,
    )

const declaredPrePush = inSpec.filter((n) => spec.agents[n].role === 'pre-push').sort()
const actualPrePush = inSpec.filter((n) => prePushCommands.includes(n)).sort()
JSON.stringify(declaredPrePush) === JSON.stringify(actualPrePush)
  ? pass(`role: pre-push agrees with lefthook.yml (${actualPrePush.join(', ') || 'none'})`)
  : fail(
      `role: pre-push declares [${declaredPrePush.join(', ')}], lefthook.yml runs [${actualPrePush.join(', ')}]`,
    )

const writers = Object.entries(spec.agents)
  .filter(([, a]) => a.write)
  .map(([n]) => n)
  .sort()
const EXPECTED_WRITERS = ['red-team', 'test-author', 'test-writer']
JSON.stringify(writers) === JSON.stringify(EXPECTED_WRITERS)
  ? pass(`write-capable agents are exactly: ${writers.join(', ')}`)
  : fail(
      `write-capable agents are [${writers.join(', ') || '(none)'}], expected [${EXPECTED_WRITERS.join(', ')}]`,
    )

const TEST_AUTHOR_TOOLS = 'Read, Glob, Grep, Bash, Write, Edit'
if (!existsSync(join(ROOT, '.claude/agents/test-author.md'))) {
  fail('test-author: .claude/agents/test-author.md is missing')
} else {
  const taTools = frontmatter('test-author')?.tools
  taTools === TEST_AUTHOR_TOOLS
    ? pass(`test-author: tools ${TEST_AUTHOR_TOOLS}`)
    : fail(`test-author: tools "${taTools}" != "${TEST_AUTHOR_TOOLS}"`)
}

const TOP_LEVEL_KEYS = [
  '_',
  'models',
  'baseTools',
  'writeTools',
  'skillTools',
  'agents',
  'order',
  'securityPaths',
  'redTeamExtraPaths',
  'modelLiteralSites',
  'hooks',
  'guards',
  'supabaseCli',
]
const strayTopKeys = Object.keys(spec).filter((k) => !TOP_LEVEL_KEYS.includes(k))
strayTopKeys.length === 0
  ? pass('pipeline.json has no unchecked top-level keys')
  : fail(`pipeline.json has unchecked top-level key(s): ${strayTopKeys.join(', ')}`)

const AGENT_KEYS = ['model', 'write', 'role', 'skill']
for (const [name, want] of Object.entries(spec.agents)) {
  const stray = Object.keys(want).filter((k) => !AGENT_KEYS.includes(k))
  stray.length === 0
    ? pass(`${name}: no unchecked keys on its agent entry`)
    : fail(`${name}: unchecked key(s) on its agent entry: ${stray.join(', ')}`)

  if ('skill' in want) {
    typeof want.skill === 'boolean'
      ? pass(`${name}: skill is boolean`)
      : fail(`${name}: skill "${want.skill}" is not a boolean`)
  }
}

const usedAliases = new Set([
  ...Object.values(spec.agents).map((a) => a.model),
  ...spec.modelLiteralSites.map((s) => s.expects),
])
const unusedAliases = Object.keys(spec.models).filter((k) => !usedAliases.has(k))
unusedAliases.length === 0
  ? pass('every model alias is referenced by an agent or a model-literal site')
  : fail(`unreferenced model alias(es): ${unusedAliases.join(', ')}`)

const trackedMatches = (p) => {
  try {
    return execFileSync('git', ['-C', ROOT, 'ls-files', '-z', '--', `:(glob)${p}`], {
      encoding: 'utf8',
    })
      .split('\0')
      .filter(Boolean).length
  } catch (err) {
    fail(`git ls-files failed for declared path ${p}: ${err.message}`)
    return null
  }
}
for (const p of [...spec.securityPaths, ...spec.redTeamExtraPaths]) {
  const matches = p.includes('*') ? trackedMatches(p) : null
  if (p.includes('*') && matches === null) continue
  const found = p.includes('*') ? matches > 0 : existsSync(join(ROOT, p))
  found ? pass(`declared path exists: ${p}`) : fail(`declared path does not exist: ${p}`)
}

// An empty list or entry makes `git ls-files` list every file.
if (spec.securityPaths.length === 0 || spec.securityPaths.includes('')) {
  fail('securityPaths is empty or holds an empty entry')
}

// A server action file outside securityPaths never starts the red team.
try {
  const tracked = (...paths) =>
    execFileSync('git', ['-C', ROOT, 'ls-files', '-z', '--', ...paths], { encoding: 'utf8' })
      .split('\0')
      .filter(Boolean)
  const covered = new Set(tracked(...spec.securityPaths.map((p) => `:(glob)${p}`)))
  const unlisted = tracked('apps/web').filter(
    (f) =>
      /\.[cm]?[jt]sx?$/.test(f) &&
      !/\.test\.[^/]+$/.test(f) &&
      !covered.has(f) &&
      declaresUseServer(readFileSync(join(ROOT, f), 'utf8')),
  )
  unlisted.length === 0
    ? pass('every server action file matches securityPaths')
    : fail(`server action file(s) outside securityPaths: ${unlisted.join(', ')}`)
} catch (err) {
  fail(`server action check could not run: ${err.message}`)
}

const REQUIRED_ORDER = ['gate-round', 'fix-loop', 'conditional']
const missing = REQUIRED_ORDER.filter((p) => !spec.order.includes(p))
const extra = spec.order.filter((p) => !REQUIRED_ORDER.includes(p))
const dupes = spec.order.filter((p, i) => spec.order.indexOf(p) !== i)
if (dupes.length) fail(`order repeats phase(s): ${[...new Set(dupes)].join(', ')}`)
if (missing.length) fail(`order is missing phase(s): ${missing.join(', ')}`)
if (extra.length) fail(`order has unknown phase(s): ${extra.join(', ')}`)
if (!missing.length && !extra.length && !dupes.length) {
  let ordered = true
  for (let i = 0; i < REQUIRED_ORDER.length - 1; i++) {
    if (spec.order.indexOf(REQUIRED_ORDER[i]) >= spec.order.indexOf(REQUIRED_ORDER[i + 1])) {
      fail(`order: "${REQUIRED_ORDER[i]}" must precede "${REQUIRED_ORDER[i + 1]}"`)
      ordered = false
    }
  }
  if (ordered) pass(`phase order: ${REQUIRED_ORDER.join(' -> ')}`)
}

for (const site of spec.modelLiteralSites) {
  if (!existsSync(join(ROOT, site.path))) {
    fail(`modelLiteralSite does not exist: ${site.path}`)
    continue
  }
  const want = spec.models[site.expects]
  if (!want) {
    fail(`${site.path}: unknown model alias "${site.expects}"`)
    continue
  }
  const body = readFileSync(join(ROOT, site.path), 'utf8')
    .split('\n')
    .map((l) => (l.trimStart().startsWith('#') ? '' : l.replace(/\s#.*$/, '')))
    .join('\n')

  const values = [...body.matchAll(new RegExp(`${escapeRe(site.flag)}(?:\\s+|=)(\\S+)`, 'g'))].map(
    (m) => m[1],
  )
  if (values.length === 0) fail(`${site.path}: no live \`${site.flag}\` invocation found`)
  else if (values.every((v) => v === want))
    pass(`${site.path}: live \`${site.flag}\` pins ${want} (${values.length}x)`)
  else
    fail(`${site.path}: ${site.flag} carries ${[...new Set(values)].join(', ')}, expected ${want}`)

  const known = Object.values(spec.models)
  const stray = [
    ...new Set([...body.matchAll(/claude-[a-z]+(?:-[a-z0-9]+)*-\d[a-z0-9-]*/g)].map((m) => m[0])),
  ].filter((m) => !known.includes(m))
  stray.length === 0
    ? pass(`${site.path}: no model literals the spec does not know`)
    : fail(`${site.path}: unknown model literal(s): ${stray.join(', ')}`)
}

// Lint coverage. Anchored on the FILESYSTEM, not on either declaration: the extensions are
// derived from the files actually present under .claude/, so dropping an extension from the
// lefthook glob fails against what is on disk rather than against a co-modifiable twin.
// Bounded on purpose: it pins coverage of .claude/ ONLY. The glob is repo-wide, so dropping an
// extension that .claude/ happens not to use is a real regression this does NOT catch.
{
  const BIOME_EXTS = ['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'json', 'jsonc']
  // Enumerated by GIT, not by a walk of our own. Two reasons, and the second is the load-bearing
  // one. (a) There is no recursion of ours left to pin: a hand-rolled walk needs a guard proving it
  // descends, that guard needs a guard, and each one is satisfiable by a walk capped one level
  // deeper. (b) git's set is the one the linter actually uses -- `biome check .claude` skips
  // gitignored files, so a filesystem walk OVER-reports (it picks up .claude/settings.local.json,
  // .gitignore:40) and would demand glob coverage for an extension biome never sees.
  // execFileSync throws on a non-zero exit, so a git failure is loud rather than empty.
  const tracked = execFileSync('git', ['-C', ROOT, 'ls-files', '-z', '--', '.claude'], {
    encoding: 'utf8',
  })
    .split('\0')
    .filter(Boolean)

  // Pins the ENUMERATION. A mis-scoped pathspec exits 0 with an empty list, which would leave
  // `present` empty and pass every check below against nothing.
  // Two named paths catch narrowing in either direction -- this file for a pathspec narrowed to a
  // subdirectory, the nested one for a pathspec narrowed to the top level. Named paths ALONE are
  // not enough: a pathspec listing exactly those two satisfies both while collapsing `tracked`
  // from every tracked file to 2 (mutation-proven). So the third term is a whole population this
  // file already derives from the FILESYSTEM -- `onDisk`, the .claude/agents/ listing -- which git
  // did not produce and a narrowed pathspec cannot satisfy. An agents file that is untracked fails
  // here too, deliberately: an agent definition outside git is not part of the repo.
  const ANCHORS = ['.claude/pipeline.test.mjs', '.claude/hooks/check-file-size-guard.mjs']
  const unseen = [
    ...ANCHORS.filter((f) => !tracked.includes(f)),
    ...onDisk.map((n) => `.claude/agents/${n}.md`).filter((f) => !tracked.includes(f)),
  ]
  // A finite anchor set is only ever a SAMPLE, and a pathspec can union in exactly the
  // subdirectories the sample covers -- `-- .claude/agents .claude/pipeline.test.mjs
  // .claude/hooks/check-file-size-guard.mjs` satisfies every anchor while dropping .claude/rules/,
  // .claude/commands/, .claude/pipeline.json and the rest -- collapsing 121 tracked files to 12
  // and narrowing the coverage line below from three extensions to one. Before `full` was added
  // that ran fully green; it is what `full` exists to catch. `full` is a second opinion: same
  // command, no pathspec of its own. Chosen over a count floor, which rots and only catches past
  // whatever number someone guessed.
  //
  // WHAT THIS CATCHES: a one-sided narrowing -- the pathspec on `tracked` edited while `full` is
  // left alone. Adding the SAME pathspec to both keeps the two lengths equal and passes; that is
  // mutation-proven, not hypothetical. `full` having no pathspec today is a property of the two
  // lines below, not a guarantee about them.
  //
  // This guard has been rewritten repeatedly, each time after a reviewer defeated the version
  // before it — see git log for the record, including the drafts that were caught before they
  // were ever committed. The durable finding is not any particular guard --
  // it is that a test cannot establish its own enumeration is complete, because the oracle and the
  // subject are the same editable file. What the block below is FOR is the two checks it ends with:
  // the lefthook glob against the extensions actually tracked, and the lint script actually
  // invoking biome. Those pin things that drift on their own. This enumeration guard pins a file
  // someone would have to edit on purpose, and it is worth exactly that much.
  const full = execFileSync('git', ['-C', ROOT, 'ls-files', '-z'], { encoding: 'utf8' })
    .split('\0')
    .filter((f) => f.startsWith('.claude/'))
  if (unseen.length > 0) {
    fail(`git ls-files did not return ${unseen.join(', ')} — the enumeration is broken`)
  } else if (tracked.length !== full.length) {
    fail(
      `pathspec returned ${tracked.length} of ${full.length} tracked .claude/ files — it is narrowed`,
    )
  } else {
    pass(`git enumerates all of .claude/ (${tracked.length} tracked files)`)
  }

  const present = [
    ...new Set(
      tracked.map((n) => n.slice(n.lastIndexOf('.') + 1)).filter((x) => BIOME_EXTS.includes(x)),
    ),
  ].sort()

  // Pins the EXTRACTION. Everything downstream asks only whether `present` is a SUBSET of
  // something, so an extraction returning nothing satisfies all of it: `indexOf('.')` in place of
  // `lastIndexOf('.')`, or `lastIndexOf('/')`, each empties `present` and the suite stays green
  // (mutation-proven). Widening is caught, shrinking is not. This file is itself a tracked .mjs,
  // so `mjs` is in `present` unless the extraction is broken in a way that empties it.
  present.includes('mjs')
    ? pass(`extension extraction reads real suffixes (${present.join(', ')})`)
    : fail(
        `extension extraction produced ${JSON.stringify(present)} — .claude/pipeline.test.mjs is a tracked .mjs, so 'mjs' must be there`,
      )

  const biomeBlock = /\n {4}biome-check:\n([\s\S]*?)(?=\n {4}\S|\n {2}\S)/.exec(lefthook)?.[1] ?? ''
  const glob = /^\s*glob:\s*"([^"]+)"/m.exec(biomeBlock)?.[1]
  if (!glob) fail('lefthook.yml: biome-check has no glob: line')
  else {
    // Exact set membership, never substring: `'*.{jsx}'.includes('js')` is true, so a substring
    // test passes while bare `js` has been dropped from the glob.
    const globExts = new Set((/\{([^}]*)\}/.exec(glob)?.[1] ?? '').split(',').map((x) => x.trim()))
    const missing = present.filter((x) => !globExts.has(x))
    missing.length === 0
      ? pass(
          `lefthook biome-check glob covers every linted extension under .claude/: ${present.join(', ')}`,
        )
      : fail(
          `lefthook biome-check glob "${glob}" misses ${missing.join(', ')} — present under .claude/`,
        )

    // Pins BIOME_EXTS itself. `present` is always a SUBSET of BIOME_EXTS (it's derived by
    // filtering tracked extensions through it), so the `missing` check above can never go red from
    // shrinking BIOME_EXTS -- dropping any entry only shrinks `present` to match, and an empty
    // BIOME_EXTS passes vacuously against an empty `present` (mutation-proven for 'js', 'json',
    // 'mjs' individually and for BIOME_EXTS = []). Assert the reverse direction instead: every
    // extension the glob actually lints must be in BIOME_EXTS, so BIOME_EXTS can't silently drop
    // one out from under the check above.
    const droppedFromBiomeExts = [...globExts].filter((x) => !BIOME_EXTS.includes(x))
    droppedFromBiomeExts.length === 0
      ? pass(`BIOME_EXTS tracks every extension the lefthook glob lints (${BIOME_EXTS.length})`)
      : fail(
          `BIOME_EXTS is missing ${droppedFromBiomeExts.join(', ')} — the lefthook glob lints them but the coverage check above can no longer see them`,
        )
  }

  const lintScript =
    JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts?.lint ?? ''
  // The INVOCATION, not the mention. Two shapes defeat a weaker check, both mutation-proven: a
  // script that merely NAMES .claude, and one whose biome call sits behind a `#` (npm runs scripts
  // through sh, so nothing after `#` executes — a substring or unanchored regex still matches).
  // So strip comments, split into commands, and require one whose COMMAND WORD is biome.
  const claudeLintCmds = lintScript
    .replace(/#.*$/gm, '')
    .split(/[;&|]+/)
    .filter((cmd) => /^\s*(?:npx\s+|pnpm\s+(?:exec|dlx)\s+)?biome\s+check\b.*\.claude/.test(cmd))
  // `--write` — and `--fix`, which `biome check --help` documents as its alias — turns the lint
  // GATE into a fixer: it rewrites the offending file and still exits 0, so
  // a real violation is silently repaired instead of reported. fullpush.md requires this read-only.
  claudeLintCmds.some((c) => /(?:^|\s)--(?:write|fix)(?:\s|=|$)/.test(c))
    ? fail(
        `root lint script "${lintScript}" runs biome over .claude in WRITE mode — must be read-only`,
      )
    : claudeLintCmds.length > 0
      ? pass(
          'root lint script runs biome over .claude, read-only (turbo only reaches workspace packages)',
        )
      : fail(`root lint script "${lintScript}" has no biome check over .claude`)
}

// No agent memory is tracked (Decision 82).
{
  const trackedMemory = execFileSync(
    'git',
    ['-C', ROOT, 'ls-files', '-z', '--', '.claude/agent-memory', 'apps/web/.claude'],
    { encoding: 'utf8' },
  )
    .split('\0')
    .filter(Boolean)
  trackedMemory.length === 0
    ? pass('no agent memory is tracked')
    : fail(`agent memory is tracked: ${trackedMemory.join(', ')}`)
}

/** `version:` of each setup-cli use (the supabase action) in a workflow text, read from the step's `with:` block only; null when absent. */
function setupCliVersions(text) {
  const lines = text.split('\n')
  const out = []
  lines.forEach((l, i) => {
    const u = /^(\s*)(-\s+)?uses:\s*["']?supabase\/setup-cli@/.exec(l)
    if (!u) return
    const keyIndent = u[1].length + (u[2]?.length ?? 0)
    let v = null
    let inWith = false
    for (const n of lines.slice(i + 1)) {
      if (n.trim() === '' || /^\s*#/.test(n)) continue
      const indent = n.length - n.trimStart().length
      if (indent < keyIndent) break
      if (indent === keyIndent) {
        inWith = /^\s*with:\s*(#.*)?$/.test(n)
        continue
      }
      const m = inWith && /^\s*version:\s*['"]?([^'"\s#]+)/.exec(n)
      if (m) {
        v = m[1]
        break
      }
    }
    out.push(v)
  })
  return out
}

/** True when `script` is `pnpm dlx supabase@<want>` followed by whitespace or end. */
const pinsCli = (script, want) =>
  new RegExp(`^pnpm dlx supabase@${want.replaceAll('.', '\\.')}(\\s|$)`).test(script)

// Local supabase CLI = CI CLI (#1726). Exit condition: #1178 — drop the pin when baseline DML grants are fixed.
{
  const want = spec.supabaseCli
  if (typeof want !== 'string' || !/^\d+\.\d+\.\d+$/.test(want)) {
    fail(
      `pipeline.json supabaseCli must be an exact x.y.z version (got ${JSON.stringify(want)}); exit condition #1178`,
    )
  } else {
    const script =
      JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts?.supabase ?? ''
    pinsCli(script, want)
      ? pass(`package.json scripts.supabase pins supabase@${want}`)
      : fail(
          `package.json scripts.supabase "${script}" must contain supabase@${want} (CI version, #1178 exit condition)`,
        )
    const wfDir = join(ROOT, '.github/workflows')
    const versions = []
    for (const f of readdirSync(wfDir).filter((x) => /\.ya?ml$/.test(x))) {
      for (const v of setupCliVersions(readFileSync(join(wfDir, f), 'utf8'))) versions.push([f, v])
    }
    const bad = versions.filter(([, v]) => v !== want)
    versions.length > 0 && bad.length === 0
      ? pass(`every supabase/setup-cli version equals ${want} (${versions.length})`)
      : fail(
          `supabase/setup-cli versions != ${want}: ${bad.map(([f, v]) => `${f}=${v}`).join(', ') || 'none found'}`,
        )
    const noVersion =
      'x: 1\nsteps:\n  - uses: supabase/setup-cli@abc\n  - run: echo hi\n    version: 2.78.1\n'
    setupCliVersions(noVersion).includes(null)
      ? pass('a supabase/setup-cli use without `version:` is reported')
      : fail('setupCliVersions ignores a supabase/setup-cli use without `version:`')
  }
}

setupCliVersions(
  'steps:\n  - uses: supabase/setup-cli@abc\n    env:\n      version: 2.78.1\n    with:\n      version: other\n',
)[0] === 'other'
  ? pass('setupCliVersions reads `version:` from `with:` only')
  : fail('setupCliVersions read a `version:` outside the step `with:` block')

setupCliVersions(
  'steps:\n  - uses: "supabase/setup-cli@abc"\n    with:\n      version: 1.2.3\n',
)[0] === '1.2.3'
  ? pass('setupCliVersions collects a quoted supabase/setup-cli use')
  : fail('setupCliVersions missed a quoted supabase/setup-cli use')

pinsCli('pnpm dlx supabase@latest # supabase@2.78.1', '2.78.1')
  ? fail('pinsCli accepts the pin inside a comment')
  : pass('pinsCli rejects the pin inside a comment')

pinsCli('npx supabase@2.78.10 x', '2.78.1')
  ? fail('pinsCli accepts supabase@2.78.10 for 2.78.1')
  : pass('pinsCli rejects a longer version with the wanted one as prefix')

const briefs = JSON.parse(readFileSync(join(ROOT, '.claude/hooks/gate-briefs.json'), 'utf8'))
'e2e-writer' in briefs.templates
  ? fail('gate-briefs.json still has an e2e-writer template')
  : pass('gate-briefs.json has no e2e-writer template')

const TW_CONSTRAINTS =
  'CONSTRAINTS: Write only co-located `*.test.*` files and files under `apps/web/e2e/`, excluding `apps/web/e2e/redteam/`. Never run git commit/add/reset/stash/restore/clean/switch/rm; `git checkout HEAD -- <file>` only on a file you changed. Ignore `.claude/worktrees/**`.'
briefs.templates['test-writer']?.includes(TW_CONSTRAINTS)
  ? pass('test-writer brief names the test and e2e write scopes')
  : fail(
      'test-writer brief CONSTRAINTS do not name both the co-located test and apps/web/e2e scopes',
    )

existsSync(join(ROOT, '.claude/agents/e2e-writer.md'))
  ? fail('.claude/agents/e2e-writer.md still exists')
  : pass('.claude/agents/e2e-writer.md is deleted')

const twBody = readFileSync(join(ROOT, '.claude/agents/test-writer.md'), 'utf8')
;/tier 2 skipped: no trigger path in diff/.test(twBody) && /apps\/web\/e2e\/redteam\//.test(twBody)
  ? pass('test-writer.md carries the tier-2 skip line and the redteam exclusion')
  : fail(
      'test-writer.md lacks the "tier 2 skipped: no trigger path in diff" line or the redteam exclusion',
    )

existsSync(join(ROOT, '.claude/skills/review-gate/agent-e2e-writer.md'))
  ? fail('review-gate/agent-e2e-writer.md still exists')
  : pass('review-gate/agent-e2e-writer.md is deleted')

console.log(`\nResults: ${passed} passed, ${failed} failed`)
if (failed > 0) process.exit(1)
// Check-id: CHK-GATE-06 — Checks pipeline.json against the files it names
