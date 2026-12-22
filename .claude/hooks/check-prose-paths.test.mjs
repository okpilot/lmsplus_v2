// Run: node --test .claude/hooks/check-prose-paths.test.mjs
//
// Pure decision logic for the prose-paths guard: token recognition, the six structural
// narrowings, the exclusion classes, waivers, baseline keys and argument parsing. Nothing
// here spawns a process or touches git — those paths live in
// check-prose-paths.repo.test.mjs.
//
// ONE filesystem read remains, and it is deliberate. The sentinel below misses both index
// sets, so `resolves` falls through to its `existsSync` tail (`grep -n 'return existsSync(t)'
// .claude/hooks/check-prose-paths.mjs` — a predicate, because the line number drifts). The
// sentinel must stay absent from the run's cwd, exactly as check-prose-paths.repo.test.mjs
// states for its own direct-evaluate cases.
// The sentinel is docs/gone.md // prose-path-ok: it MUST NOT resolve — it IS the miss case that drives `resolves` to its filesystem tail, so a repo where it resolved would silently void the assertion
//
// Every case is MUTATION-PINNED: the opening comment names the break that turns it red, and
// every break was EXECUTED before being written down (`code-style.md` §7 — a `MUTATION:` line
// is a prose claim). Some breaks redden a GROUP of cases rather than one; those carry a
// `GROUP:` marker naming the mutation id. The EXACT set each break reddens is DATA, in
// check-prose-paths.mutations.json, and `node .claude/hooks/run-mutations.mjs --guard
// check-prose-paths` re-derives it — do not hand-maintain a second copy here.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildIndex,
  classify,
  commentProse,
  corpusFiles,
  inPathCorpus,
  looksLikePath,
  main,
  markdownProse,
  normalise,
  PATH_RE,
  parseWaiver,
  pathKey,
  proseLines,
  resolves,
  stagedPaths,
  staleBaselineEntries,
} from './check-prose-paths.mjs'

/** A tracked-file fixture, so no case depends on the live tree. */
const TRACKED = [
  'apps/web/lib/report-queries/report.ts',
  'docs/plan.md',
  '.claude/hooks/check-prose-paths.mjs',
  'supabase/migrations/20260311000001_initial_schema.sql',
]

const INDEX = buildIndex(TRACKED)
const TOP = INDEX.toplevel

/** Tokens the regex recognises on one line, before any narrowing is applied. */
const tokens = (line) => [...line.matchAll(PATH_RE)].map((m) => m[1])

/** Classify with the gitignore oracle pinned, so no case depends on a real `.gitignore`. */
const cls = (tok, line = 'prose', ignored = false) => classify(tok, line, INDEX, () => ignored)

/** Run the CLI's argument parser in-process, capturing its diagnostics. */
function capture(args) {
  const real = console.error
  const lines = []
  console.error = (...a) => lines.push(a.join(' '))
  try {
    return { code: main(args), err: lines.join('\n') }
  } finally {
    console.error = real
  }
}

// ---------------------------------------------------------------- the six narrowings

test('rejects a leading slash as a token that names nothing in the repo', () => {
  // MUTATION: replace the `tok.startsWith('/')` return in looksLikePath with `if (false)` →
  // `/docs/plan.md` reads as a repo path. The fixture carries a known extension on purpose:
  // an absolute token WITHOUT one (`/usr/bin/env`) is already rejected by the top-level test
  // three lines further down, so it cannot reach this mechanism and would survive the break.
  assert.equal(looksLikePath('/docs/plan.md', TOP), false)
  assert.equal(looksLikePath('docs/plan.md', TOP), true)
})

test('rejects an npm specifier at the regex rather than by a later rule', () => {
  // MUTATION: drop `@` from PATH_RE's lookbehind character class → the specifier is admitted
  // at its SECOND segment, which is a token nobody wrote and which resolves nowhere.
  assert.deepEqual(tokens('import from @repo/ui/question-card.tsx here'), [])
})

test('requires two non-empty segments, so a bare name is not a location', () => {
  // MUTATION: relax looksLikePath's `segs.length < 2` to `< 1` → `plan.md` and every
  // `Next.js`-shaped English word with a matching extension become path claims.
  assert.equal(looksLikePath('plan.md', TOP), false)
  assert.equal(looksLikePath('Next.js', TOP), false)
})

test('requires a path shape: an extension, a trailing slash, a glob or a real top-level entry', () => {
  // MUTATION: make looksLikePath's final `toplevel.has(segs[0])` return `true` → English
  // alternation (`status/summary`, `origin/master`) is counted as a path, which calibration
  // measured as the single largest false class.
  assert.equal(looksLikePath('status/summary', TOP), false)
  assert.equal(looksLikePath('origin/master', TOP), false)
  assert.equal(looksLikePath('apps/web/nope', TOP), true, 'apps is a real top-level entry')
  assert.equal(looksLikePath('docs/guide/', TOP), true, 'trailing slash')
  assert.equal(looksLikePath('docs/*', TOP), true, 'glob tail')
})

// GROUP: extension-alternation-shortest-first-and-no-lookahead
test('keeps a long extension whole instead of truncating it to a shorter one', () => {
  // MUTATION: rebuild PATH_RE with the extension alternation sorted SHORTEST-first AND the
  // trailing `(?![\w-])` removed. Both halves are required: sorted shortest-first alone still
  // matches `a.tsx`, because the lookahead refuses the `x` left over after `.ts` and the engine
  // backtracks. Verified by executing each half separately — neither changes this line.
  assert.deepEqual(tokens('a.tsx'), ['a.tsx'])
  assert.deepEqual(tokens('my.json'), ['my.json'])
})

// GROUP: extension-alternation-shortest-first-and-no-lookahead
test('refuses an extension glued to further word characters', () => {
  // MUTATION: delete PATH_RE's trailing `(?![\w-])` → `a.ts-b` yields `a.ts` and `my.json5`
  // yields `my.json`, both tokens nobody wrote, which then fail to resolve and are reported.
  assert.deepEqual(tokens('a.ts-b'), [])
  assert.deepEqual(tokens('my.json5'), [])
})

// GROUP: directory-suffixes-not-indexed, context-relative-suffix-lookup-removed
test('resolves a reference relative to a directory under discussion', () => {
  // MUTATION: drop the `for (const d of dirSet)` suffix loop in buildIndex → the directory
  // token below stops being a tail of a real DIRECTORY and is reported as a dead path.
  // Narrowing 5: the file-suffix half alone still resolves the second token, so only the first
  // line reddens. Neither token is all-alphabetic, so the english-alternation branch cannot
  // reach them and its own break leaves this case green — measured, after it did not.
  assert.equal(cls('lib/report-queries/'), 'context-relative')
  assert.equal(cls('report-queries/report.ts'), 'context-relative')
})

test('counts a tracked file and a tracked directory as resolving', () => {
  // MUTATION: drop `index.dirSet.has(t)` from resolves → a citation of a directory that holds
  // tracked files becomes a candidate, and the run is dominated by correct prose. The fixture
  // directory is one that exists in NO worktree: `resolves` falls back to `existsSync`, so a
  // path that is also on disk survives the break and reports nothing.
  assert.equal(resolves('docs/plan.md', INDEX), true)
  assert.equal(resolves('apps/web/lib/report-queries', INDEX), true)
  assert.equal(resolves('docs/gone.md', INDEX), false)
})

test('strips a ./ prefix before any index lookup so a ./- prefixed citation resolves correctly', () => {
  // normalise is exported (not just internal) so measure-prose-paths.mjs can import it —
  // a second copy there would diverge on the first regex edit and silently move tokens
  // between the classes it counts (commit 82cdba3d).
  //
  // MUTATION: remove the .replace(/^\.\//, '') term from normalise. Verified by execution in a
  // scratch copy: exactly one test fails and it is THIS one — no other case reddens. It fails
  // on the FIRST assertion — normalise returns the ./-prefixed path unstripped — so the cls()
  // assertion is NOT reached under this mutation. cls() pins the end-to-end path separately:
  // a ./-prefixed token misses every index set (trackedSet, dirSet and suffixes all hold
  // paths without the prefix) and classify, which has no existsSync fallback of its own,
  // would report 'unresolved' instead of 'context-relative'.
  assert.equal(normalise('./docs/plan.md'), 'docs/plan.md')
  assert.equal(cls('./docs/plan.md'), 'context-relative')
})

// ---------------------------------------------------------------- exclusion classes

// GROUP: glob-class-removed, placeholder-class-removed, brace-expansion-class-removed
test('names the pattern-shaped classes rather than reporting them', () => {
  // MUTATION: neutralise any one of classify's GLOB, PLACEHOLDER or brace-expansion branches
  // → that shape falls through to `unresolved` and blocks a commit over prose that asserts a
  // pattern, a stand-in name, or a fragment of a shell word — none of which name a file.
  assert.equal(cls('.claude/hooks/*.mjs'), 'glob')
  assert.equal(cls('apps/**'), 'glob')
  assert.equal(cls('path/to/x.ts'), 'placeholder')
  assert.equal(cls('<name>/x.ts'), 'placeholder')
  // TRAIL has already stripped the closing `>` by the time classify runs, so this is the
  // shape a trailing `<name>` in prose actually arrives as. PLACEHOLDER alone does not match
  // it — the unpaired-angle half of the branch is what does.
  assert.equal(cls('.claude/agents/<name'), 'placeholder')
  assert.equal(cls('a{b}/c.ts'), 'brace-expansion')
})

// GROUP: parent-relative-class-removed, url-class-removed, npm-class-removed,
// frozen-historical-class-removed, node-modules-class-removed
test('names the provenance classes rather than reporting them', () => {
  // MUTATION: neutralise any one of classify's context-relative, URL, npm-specifier,
  // frozen-historical or node_modules branches → prose that cites a parent-relative path, a
  // link, a package specifier, the FROZEN packages/db/migrations tree, or a dependency's own
  // file is reported as a dead repo path.
  assert.equal(cls('../x/y.md'), 'context-relative')
  assert.equal(cls('docs/x.md', 'see https://example.com/docs/x.md today'), 'URL')
  assert.equal(cls('@scope/pkg/x.ts'), 'npm-package-specifier')
  assert.equal(cls('packages/db/migrations/old.sql'), 'frozen-historical')
  assert.equal(cls('node_modules/react/index.js'), 'node_modules')
})

// GROUP: gitignored-class-removed
test('names a gitignored artifact rather than reporting it', () => {
  // MUTATION: neutralise classify's `isIgnored(t)` branch → every generated or runtime
  // artifact named in prose is reported, and the remedy is a waiver on each one.
  assert.equal(cls('apps/web/.next/build.js', 'prose', true), 'gitignored-artifact')
})

// GROUP: untracked-notes-exempted, spec-prefix-untracked-note-dropped, work-prefix-untracked-note-dropped
test('reports a dead citation into the gitignored spec and working-notes trees', () => {
  // MUTATION: drop the UNTRACKED_NOTE_PREFIXES term from the gitignored branch → a citation of a
  // deleted or never-committed spec or `.work/` note classifies as an artifact and passes.
  assert.equal(cls('.spec-workflow/specs/gone/tasks.md', 'prose', true), 'unresolved')
  assert.equal(cls('.work/handover.md', 'prose', true), 'unresolved')
})

test('names the English-shaped classes but keeps a directory reference reportable', () => {
  // MUTATION: drop the `!tok.endsWith('/')` term from the english-alternation test → a
  // genuinely dead directory citation, all-alphabetic and slash-terminated like the second
  // token below, is swallowed as English alternation — which the guard's own comment records
  // as the worse failure, because it hides findings and nothing downstream can tell.
  assert.equal(cls('user/session/question'), 'english-alternation')
  assert.equal(cls('docs/guide/'), 'unresolved')
})

// GROUP: slash-joined-list-class-removed, migration-prefix-class-removed
test('names a slash-joined filename list and a migration timestamp reference', () => {
  // MUTATION: neutralise classify's slash-joined-list or migration-prefix branch → the
  // `tech.md/decisions.md` shape, and the timestamp-prefix form every rule file uses to cite
  // a migration, both block commits over prose that names no file.
  assert.equal(cls('tech.md/decisions.md'), 'slash-joined-list')
  assert.equal(cls('supabase/migrations/20260410000009'), 'migration-prefix-ref')
  assert.equal(cls('supabase/migrations/2026041000000900'), 'unresolved', '16 digits is not one')
})

// ---------------------------------------------------------------- prose extraction

// ---------------------------------------------------------------- corpus

// GROUP: spec-workflow-tree-in-corpus
test('keeps the retired .spec-workflow tree out of the corpus', () => {
  // MUTATION: put '.spec-workflow/' back into CORPUS → the retired tree is graded again.
  assert.equal(inPathCorpus('.spec-workflow/specs/x/design.md'), false)
  assert.equal(inPathCorpus('.spec-workflow/steering/tech.md'), false)
  assert.equal(inPathCorpus('docs/a.md'), true)
})

test('excludes a data file, which has no prose to grade', () => {
  // MUTATION: delete the DATA_EXT test in inPathCorpus → this guard's own baseline, a list of
  // quoted dead paths, is read as prose and every row becomes a finding about itself.
  assert.equal(inPathCorpus('.claude/prose-paths.json'), false)
  assert.deepEqual(corpusFiles(['docs/a.md', '.claude/x.json']), ['docs/a.md'])
})

// ---------------------------------------------------------------- waivers

test('accepts an inline waiver carrying a written reason', () => {
  // MUTATION: delete the WAIVER_RE branch in parseWaiver → the escape hatch disappears, and
  // the only remedy for prose that must name an absent file becomes a baseline row.
  // GROUP: waiver-never-recognised
  assert.deepEqual(
    parseWaiver('x <!-- prose-path-ok: this names the file a later commit deletes -->'),
    { reason: 'this names the file a later commit deletes' },
  )
  assert.equal(parseWaiver('x — no marker here'), null)
})

test('rejects a waiver whose reason asserts nothing', () => {
  // MUTATION: delete the letters floor from parseWaiver →
  // `// prose-path-ok: ok` suppresses a finding at zero cost.
  // GROUP: waiver-never-recognised, waiver-reason-floor-removed
  for (const r of ['ok', 'false positive', 'noise', 'too short']) {
    assert.ok(parseWaiver(`// prose-path-ok: ${r}`).problem, r)
  }
})

test('rejects a waiver reason of punctuation padding', () => {
  // MUTATION: count every non-space character instead of letters → twenty dots clear the floor.
  // GROUP: waiver-reason-floor-removed, waiver-floor-counts-punctuation, waiver-never-recognised
  assert.ok(parseWaiver('// prose-path-ok: ....................').problem)
})

test('rejects a waiver reason of repeated n/a', () => {
  // MUTATION: count every non-space character instead of letters → the repeats clear the floor.
  // GROUP: waiver-reason-floor-removed, waiver-floor-counts-punctuation, waiver-never-recognised
  assert.ok(parseWaiver('// prose-path-ok: n/a n/a n/a n/a n/a n/a n/a n/a').problem)
})

test('rejects a waiver reason of 19 letters', () => {
  // MUTATION: drop the floor → 19 letters pass.
  // GROUP: waiver-reason-floor-removed, waiver-never-recognised, waiver-floor-counts-punctuation
  assert.ok(parseWaiver('// prose-path-ok: abcdefghi, jklmnopqrs').problem)
})

test('accepts a waiver reason of exactly 20 letters', () => {
  // GROUP: waiver-never-recognised, waiver-floor-boundary-off-by-one
  const r = parseWaiver('// prose-path-ok: abcdefghij, klmnopqrst')
  assert.equal(r.problem, undefined)
  assert.equal(r.reason, 'abcdefghij, klmnopqrst')
})

// ---------------------------------------------------------------- baseline keys

test('keys a finding on its line content, not on its line number or spacing', () => {
  // MUTATION: drop the `.trim()` from pathKey's hash input → re-indenting a bullet invalidates
  // its baseline row, so an edit that never touched the citation reports a stale row.
  assert.equal(
    pathKey('docs/x.md', '  see docs/gone.md  '),
    pathKey('docs/x.md', 'see docs/gone.md'),
  )
  assert.notEqual(
    pathKey('docs/x.md', 'see docs/gone.md'),
    pathKey('docs/y.md', 'see docs/gone.md'),
  )
})

test('keys a repeated identical line separately from its first occurrence', () => {
  // MUTATION: make pathKey ignore `occurrence` (return the bare key always) → once the first
  // copy is baselined, a second identical dead citation inherits its row and is admitted.
  assert.notEqual(
    pathKey('docs/x.md', 'see docs/gone.md', 1),
    pathKey('docs/x.md', 'see docs/gone.md'),
  )
})

test('reports a baseline row that describes no live finding as stale', () => {
  // MUTATION: return `[]` from staleBaselineEntries → the ratchet stops being shrink-only, and
  // a corrected citation leaves its row behind forever with nothing noticing.
  const findings = new Map([['docs/a.md@0123456789abcdef', {}]])
  assert.deepEqual(
    staleBaselineEntries(findings, {
      'docs/a.md@0123456789abcdef': 'live',
      'docs/a.md@deadbeefdeadbeef': 'gone',
    }),
    ['docs/a.md@deadbeefdeadbeef'],
  )
})

// ---------------------------------------------------------------- staged enumeration

test('takes both paths of a staged rename', () => {
  // MUTATION: set `count` to 1 unconditionally in stagedPaths → the NUL stream desyncs on the
  // first rename, the destination is read as the next status token, fails the `/^[A-Z]\d*$/`
  // shape, and the desync check THROWS. Traced, not predicted: silent wrong scoping at exit 0
  // is what that check PREVENTS, not what this break produces — the case below pins the check.
  const raw = Buffer.from(
    ['M', 'docs/a.md', 'R100', 'docs/old.md', 'docs/new.md', 'A', 'docs/c.md', ''].join('\0'),
  )
  assert.deepEqual(stagedPaths(raw), ['docs/a.md', 'docs/old.md', 'docs/new.md', 'docs/c.md'])
})

test('aborts on a desynchronised name-status stream', () => {
  // MUTATION: `void status` instead of throwing on an unrecognised status → a desync is
  // absorbed and the guard grades a scope nobody chose, at exit 0. `continue` is NOT the
  // break: the loop carries no update expression, so skipping `i += 1 + count` hangs.
  assert.throws(() => stagedPaths(Buffer.from(['M', 'a.md', 'b.md'].join('\0'))), /unrecognised/)
})

// ---------------------------------------------------------------- argument parsing

test('refuses a positional argument, because the guard self-enumerates', () => {
  // MUTATION: delete the `positional.length > 0` branch in main → a caller passing a filtered
  // file list reopens the hole self-enumeration closes, and the omitted file is never read.
  const res = capture(['docs/a.md'])
  assert.equal(res.code, 2)
  assert.match(res.err, /takes flags only/)
})

test('refuses an unknown flag', () => {
  // MUTATION: delete the `unknown.length > 0` branch in main → a typo (`--updat-baseline`) is
  // ignored and the run silently does something other than what was asked.
  const res = capture(['--bogus'])
  assert.equal(res.code, 2)
  assert.match(res.err, /unknown flag/)
})

test('refuses two modes in one invocation', () => {
  // MUTATION: delete the `new Set(flags).size > 1` branch in main → whichever branch is tested
  // first wins and the other request is dropped with no diagnostic.
  const res = capture(['--all', '--update-baseline'])
  assert.equal(res.code, 2)
  assert.match(res.err, /separate modes/)
})

// ---------------------------------------------------------------- prose extraction

test('skips a fenced code block', () => {
  // MUTATION: delete the fence tracking in markdownProse → code samples are graded as prose.
  const md = ['a prose line', '```json', '{ "path": "docs/gone.md" }', '```', 'tail'].join('\n')
  const kept = markdownProse(md).map((l) => l.n)
  // GROUP: markdown-fence-not-tracked
  assert.deepEqual(kept, [1, 5])
})

test('closes a fence only on a fence of the same character and length', () => {
  // MUTATION: drop the character/length comparison in the fence-close branch → a `~~~`
  // inside a ```-fenced block closes it, and the real prose line after the block is swallowed.
  // The `~~~~` line is as long as the opener but a different character; the ``` line is the same
  // character but shorter: each alone must leave the fence open.
  const md = ['````', 'code', '~~~~', 'mid code', '```', 'still code', '````', 'prose'].join('\n')
  // GROUP: markdown-fence-not-tracked, markdown-fence-closes-on-anything,
  // markdown-fence-close-ignores-char, markdown-fence-close-ignores-length
  assert.deepEqual(
    markdownProse(md).map((l) => l.n),
    [8],
  )
})

test('skips an indented code block but keeps an indented list item', () => {
  // MUTATION: delete the list-marker carve-out from the indented-block test → nested bullets
  // drop out of scope silently.
  const md = ['intro', '', '    code block line', '    - a nested bullet'].join('\n')
  // GROUP: indented-block-list-carveout-dropped
  assert.deepEqual(
    markdownProse(md).map((l) => l.n),
    [1, 2, 4],
  )
})

test('reads only comment lines in a code file, never its data', () => {
  // MUTATION: make commentProse return every line → string data in the hook suites is graded.
  // GROUP: code-file-data-lines-read-as-prose
  const js = [
    'const x = "docs/gone.md" // not a comment line',
    '// a comment line',
    '  * a block continuation',
  ].join('\n')
  assert.deepEqual(
    commentProse(js).map((l) => l.n),
    [2, 3],
  )
})

test('treats a file with no prose form as carrying none', () => {
  // MUTATION: fall through to markdownProse for an unknown extension → data files are graded.
  // GROUP: unknown-extension-falls-through-to-markdown
  assert.deepEqual(proseLines('.claude/limits.json', '{ "k": "docs/gone.md" }'), [])
  assert.equal(proseLines('.claude/rules/x.md', 'a prose line').length, 1)
  assert.equal(proseLines('.claude/hooks/x.mjs', '// a comment').length, 1)
})

test('reads the body of a block comment whose lines carry no leading star', () => {
  // MUTATION: delete the `if (inBlock)` branch at the top of commentProse's callback.
  // GROUP: block-body-unread
  const src = ['/*', '  a sentence', '*/', 'const x = 1'].join('\n')
  assert.deepEqual(
    commentProse(src).map((p) => p.text.trim()),
    ['/*', 'a sentence', '*/'],
  )
})

test('does not open a block on a slash-star inside a comment line', () => {
  // MUTATION: change the opener test to `line.includes('/*')` → a `/*` inside a comment line
  // opens a phantom block and every later line is graded as prose. The fixture line must BE a
  // comment: `opens` is only consulted inside the COMMENT_RE branch.
  // GROUP: block-opener-unanchored
  const src = ['// see /* for the shape', 'const cap = 1', 'more code'].join('\n')
  assert.deepEqual(
    commentProse(src).map((c) => c.text),
    ['// see /* for the shape'],
  )
})

test('does not let an info-string opener close an open fence', () => {
  // MUTATION: drop the `line.slice(fenceOpen[0].length).trim() === ''` term from the fence
  // closer. The inner opener must start its own line: the fence regex anchors at column 0..3.
  // GROUP: fence-closer-ignores-trailing
  const md = ['```', '```js', 'still code', '```', 'real prose'].join('\n')
  assert.deepEqual(
    markdownProse(md).map((p) => p.text),
    ['real prose'],
  )
})

test('ignores a citation in the dated run log', () => {
  // MUTATION: empty EXCLUDED_PATHS → a dated history entry is graded as live prose.
  // GROUP: run-log-not-excluded
  assert.equal(inPathCorpus('.claude/run-log.md'), false)
  assert.equal(inPathCorpus('.claude/rules/x.md'), true)
})
