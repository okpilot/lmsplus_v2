#!/usr/bin/env node

// Mechanical guard: mechanises Decisions 86 and 413 — docs/decisions.md holds one line per
// decision and docs/limitations.md one line per limitation (`L<N>`), never edited; a later line
// marks the old one `Superseded by N.` or `Amended by N.` (`L<N>` in docs/limitations.md, which
// also allows `Ended by #<PR>.`). Blocks any edit to an EXISTING line other than an appended
// marker, plus any line-format or numbering break in the new file.
//
// Usage:  node .claude/hooks/check-decisions-ledger.mjs <commit-msg-file>   (commit-msg)
//         node .claude/hooks/check-decisions-ledger.mjs --base <ref>        (CI: merge-base <ref> HEAD vs HEAD)
//         node .claude/hooks/check-decisions-ledger.mjs --base-merge-parent (CI: --base HEAD^1 on the PR merge checkout)
// Exit:   0 = no ledger was edited outside the allowed shape
//         1 = at least one finding — fix it, or waive it (see below)
//         2 = the check COULD NOT RUN (usage, git failure, unreadable message file)
//
// Checks:
//   F1 every entry line matches `## <N|L<N>> — <YYYY-MM-DD> — <text>`        — never waivable
//   F2 entry numbers strictly consecutive (each = previous + 1)              — never waivable
//   I1 every OLD entry number still exists in NEW                           — waivable per number
//   I2 an OLD entry's body is byte-identical in NEW, and NEW's trailing      — waivable per number
//      markers are a SUPERSET of OLD's
//   I3 the header (everything before the first `## ` line) is unchanged      — waivable as `header`/`limitations-header`
// NEW absent while OLD present is a whole-file deletion — always a finding, never waivable.
// Both absent (path never existed) is a clean run: nothing to check.
// A unit whose NEW is byte-identical to OLD is clean: F1/F2 grade only a commit that touches the file.
//
// Escape hatch, one per token: a commit-message trailer
//     Ledger-edit-ok: <N|header|L<N>|limitations-header> — <reason>
// naming ONE token, carrying a written reason
// (at least MIN_REASON letters; see TRAILER_RE and letterCount below). A waiver naming a token no finding needs is reported, not an error.
//
// Absent-vs-fault: `git ls-tree`/`git ls-files --stage` decide presence — empty stdout is
// ABSENT, a non-zero exit is a FAULT and propagates to exit 2. `git cat-file -e` is never used
// here: it exits 128 for both, so a probe built on it fails open (reference-git-probe-absent-vs-fault).
//
// `Ledger-edit-ok:` is read only from a message's last paragraph, column 0, comments dropped,
// message truncated at a `git commit -v` scissors line first (see trailerBlock).

// Baseline: commit-msg mode compares the staged ledger with `git merge-base origin/master HEAD`
// (resolved only when the staged ledger differs from HEAD's; an unresolvable origin/master or
// merge-base is exit 2, never a fallback to HEAD), so a line added earlier on the branch may be
// edited freely; waivers are the message file plus the trailers of every non-merge commit in
// `<merge-base>..HEAD` (under `--amend` the amended commit's old message is in that range and
// still waives). --base compares merge-base(<ref>, HEAD) with HEAD; waivers are the trailers of
// every non-merge commit in `<ref>..HEAD`. --base-merge-parent is --base with `<ref>` = HEAD^1
// (the base-branch side of the pull_request test merge); HEAD without a second parent is exit 2.
// commit-msg mode exits 0 while MERGE_HEAD resolves.

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { argv, exit } from 'node:process'
import { pathToFileURL } from 'node:url'

const MAX_BUFFER = 64 * 1024 * 1024
const ORIGIN_REF = 'origin/master'

// `markerRe` is anchored to the END of the line: Decision 86's own text contains the phrase
// "Superseded by N (or Amended by N)" MID-SENTENCE, followed by more prose — this pattern
// requires the marker sentence to be the line's last characters, so it never matches there.
const LEDGERS = [
  {
    path: 'docs/decisions.md',
    prefix: '',
    headerToken: 'header',
    markerRe: / (Superseded|Amended) by (\d+(?:, \d+)*)\.$/,
  },
  {
    path: 'docs/limitations.md',
    prefix: 'L',
    headerToken: 'limitations-header',
    markerRe:
      / (Superseded|Amended|Ended) by ((?<=Ended by )#\d+|(?<!Ended by )L\d+(?:, L\d+)*)\.$/,
  },
]
const [DECISIONS] = LEDGERS

const entryRe = ({ prefix }) => new RegExp(`^## ${prefix}(\\d+) — (\\d{4}-\\d{2}-\\d{2}) — (.+)$`)

/** The one ledger that a waiver token names: `L…` and `limitations-header` name the limitations,
 *  every other token the decisions. */
const ledgerOf = (token) =>
  LEDGERS.findLast((l) => token === l.headerToken || token.startsWith(l.prefix))

const TRAILER_RE = /^Ledger-edit-ok:\s*(\S+)\s*[—:-]\s*(.+?)\s*$/

// `git commit -v` / core.commentChar default: everything from this line on is the diff git
// appended for editing convenience, never part of the message.
export const SCISSORS_RE = /^\S -{24} >8 -{24}$/

/** A waiver reason needs at least MIN_REASON ASCII letters (a-z, A-Z); punctuation, digits and spaces do not count. */
export const MIN_REASON = 20
export const letterCount = (s) => (s.match(/[a-zA-Z]/g) ?? []).length

function git(args, input) {
  return execFileSync('git', args, { maxBuffer: MAX_BUFFER, input })
}

// ---------------------------------------------------------------- pure: parsing

/**
 * Strip the ledger's trailing marker sentences off a line, one at a time (so
 * `Superseded by 30. Amended by 40.` yields two markers). Returns the remaining body and the set of `<Kind> <N>` pairs found — one pair per number in a comma list, since
 * `Amended by 20, 82.` names two decisions amending this one.
 */
export function splitMarkers(line, { markerRe } = DECISIONS) {
  let body = line
  const markers = new Set()
  let m = markerRe.exec(body)
  while (m) {
    const kind = m[1]
    for (const n of m[2].split(',').map((s) => s.trim())) markers.add(`${kind} ${n}`)
    body = body.slice(0, m.index)
    m = markerRe.exec(body)
  }
  return { body, markers }
}

/**
 * Split ledger text into the header (every line before the first `## ` line) and the entry
 * lines (every later non-blank line, in order, as raw strings — format validation is a
 * separate step so a malformed line can still be reported rather than silently dropped).
 */
export function parseLedger(text) {
  // No trailing-newline pop: `text.split('\n')` turns a file's final `\n` into one trailing
  // '' element, and the blank-line skip in the entries loop below already discards it —
  // a second guard for the same case would be dead code, never reachable differently.
  const rawLines = text.split('\n')
  let i = 0
  const headerLines = []
  while (i < rawLines.length && !rawLines[i].startsWith('## ')) {
    headerLines.push(rawLines[i])
    i++
  }
  const entries = []
  for (; i < rawLines.length; i++) {
    if (rawLines[i].trim() === '') continue
    entries.push(rawLines[i])
  }
  return { header: headerLines.join('\n'), entries }
}

/** Entry lines that do not match the ledger's entry form. F1 — never waivable. */
export function checkFormat(entries, ledger = DECISIONS) {
  const re = entryRe(ledger)
  return entries.filter((raw) => !re.test(raw))
}

/** Parsed `{num, raw}` for every entry that DOES match `entryRe`, in file order. */
function parsedEntries(entries, ledger) {
  const re = entryRe(ledger)
  const out = []
  for (const raw of entries) {
    const m = re.exec(raw)
    if (m) out.push({ num: Number(m[1]), raw })
  }
  return out
}

/**
 * Non-consecutive numbers among the entries that DID parse (a malformed line is F1's
 * business, not F2's). F2 — never waivable.
 */
export function checkNumbering(entries, ledger = DECISIONS) {
  const { prefix } = ledger
  const parsed = parsedEntries(entries, ledger)
  const offenders = []
  for (let i = 1; i < parsed.length; i++) {
    if (parsed[i].num !== parsed[i - 1].num + 1) {
      offenders.push(
        `## ${prefix}${parsed[i].num} follows ## ${prefix}${parsed[i - 1].num}, expected ## ${prefix}${parsed[i - 1].num + 1}`,
      )
    }
  }
  return offenders
}

/** One OLD entry vs its NEW counterpart (or absence) — `null` when nothing changed. */
function checkEntry(num, oldRaw, newRaw, ledger) {
  const token = `${ledger.prefix}${num}`
  if (newRaw === undefined) {
    return { token, kind: 'missing', detail: `## ${token} — line removed entirely` }
  }
  const oldSplit = splitMarkers(oldRaw, ledger)
  const newSplit = splitMarkers(newRaw, ledger)
  if (oldSplit.body !== newSplit.body) {
    return {
      token,
      kind: 'body',
      detail: `## ${token} — body edited (only an appended marker is allowed)`,
    }
  }
  const droppedMarkers = [...oldSplit.markers].filter((mk) => !newSplit.markers.has(mk))
  if (droppedMarkers.length > 0) {
    return {
      token,
      kind: 'marker',
      detail: `## ${token} — lost marker(s): ${droppedMarkers.join(', ')}`,
    }
  }
  return null
}

/**
 * I1/I2/I3: OLD entries must all survive in NEW, unedited except for an appended marker; the
 * header must be unchanged. Returns `{token, kind, detail}` findings — `token` is an entry
 * number with its prefix or the ledger's `headerToken`, matching what a `Ledger-edit-ok:` trailer names.
 */
export function checkImmutability(oldLedger, newLedger, ledger = DECISIONS) {
  const offenders = []
  if (oldLedger.header !== newLedger.header) {
    offenders.push({
      token: ledger.headerToken,
      kind: 'header',
      detail: `${ledger.path} header changed`,
    })
  }
  const newByNum = new Map()
  for (const { num, raw } of parsedEntries(newLedger.entries, ledger)) newByNum.set(num, raw)

  for (const { num, raw: oldRaw } of parsedEntries(oldLedger.entries, ledger)) {
    const finding = checkEntry(num, oldRaw, newByNum.get(num), ledger)
    if (finding) offenders.push(finding)
  }
  return offenders
}

/** A message's trailer paragraph: truncated at a `-v` scissors line, `#`-comments dropped,
 *  then lines after the last blank line. */
export function trailerBlock(message) {
  const lines = message.split('\n')
  const cut = lines.findIndex((line) => SCISSORS_RE.test(line))
  const scoped = cut === -1 ? lines : lines.slice(0, cut)
  const raw = scoped.filter((line) => !line.startsWith('#'))
  while (raw.length > 0 && raw[raw.length - 1] === '') raw.pop()
  let lastBlank = -1
  for (let i = 0; i < raw.length; i++) {
    if (raw[i].trim() === '') lastBlank = i
  }
  return raw.slice(lastBlank + 1)
}

/** `Ledger-edit-ok:` trailers in `trailerBlock(message)`. An unusable waiver is an ERROR. */
export function parseWaivers(message) {
  const waivers = new Map()
  const problems = []
  for (const line of trailerBlock(message)) {
    const m = TRAILER_RE.exec(line)
    if (!m) continue
    const [, token, reason] = m
    if (letterCount(reason) < MIN_REASON) {
      problems.push(
        `Ledger-edit-ok(${token}): the reason must state why this edit is safe (at least ${MIN_REASON} letters, not "${reason}")`,
      )
      continue
    }
    waivers.set(token, reason)
  }
  return { waivers, problems }
}

/** Union of the waivers of every message; any unusable waiver is a problem. */
function parseAllWaivers(messages) {
  const waivers = new Map()
  const problems = []
  for (const message of messages) {
    const parsed = parseWaivers(message)
    for (const [token, reason] of parsed.waivers) waivers.set(token, reason)
    problems.push(...parsed.problems)
  }
  return { waivers, problems }
}

/** F1/F2 (always) plus I1-I3 (only when OLD is present) findings, before waivers are applied. */
function collectFindings(oldText, newLedger, ledger) {
  const findings = [
    ...checkFormat(newLedger.entries, ledger).map((raw) => ({
      token: null,
      kind: 'format',
      detail: `malformed entry line: ${raw}`,
    })),
    ...checkNumbering(newLedger.entries, ledger).map((detail) => ({
      token: null,
      kind: 'numbering',
      detail,
    })),
  ]
  if (oldText !== null) {
    findings.push(...checkImmutability(parseLedger(oldText), newLedger, ledger))
  }
  return findings
}

/** Drop every finding whose token is waived; a waiver of this ledger that matches nothing
 *  surfaces separately. */
function applyWaivers(findings, waivers, ledger) {
  const applied = new Set()
  const offenders = []
  for (const f of findings) {
    if (f.token !== null && waivers.has(f.token)) {
      applied.add(f.token)
      continue
    }
    offenders.push(f)
  }
  const unusedWaivers = [...waivers.keys()].filter((t) => !applied.has(t) && ledgerOf(t) === ledger)
  return { offenders, unusedWaivers }
}

/**
 * One unit's worth of work: `oldText`/`newText` are ledger content or `null` (absent),
 * `messages` are the commit messages whose trailers waive per-token immutability findings.
 * Pure — no git, no fs — so every branch is covered by check-decisions-ledger.test.mjs.
 */
export function checkUnit({ oldText, newText, messages, ledger = DECISIONS }) {
  const { waivers, problems } = parseAllWaivers(messages)
  if (problems.length > 0) return { problems, offenders: [], unusedWaivers: [] }

  if (newText === null) {
    if (oldText === null) return { problems: [], offenders: [], unusedWaivers: [] }
    return {
      problems: [],
      offenders: [{ token: null, kind: 'deleted', detail: `${ledger.path} deleted` }],
      unusedWaivers: [],
    }
  }

  if (oldText === newText) return { problems: [], ...applyWaivers([], waivers, ledger) }

  const findings = collectFindings(oldText, parseLedger(newText), ledger)
  return { problems: [], ...applyWaivers(findings, waivers, ledger) }
}

// ---------------------------------------------------------------- git-facing reads

/** `true` on exit 0, `false` on exit 1, throws on anything else (a fault, never "no"). */
function gitProbe(args) {
  try {
    git(args)
    return true
  } catch (err) {
    if (err.status === 1 && !err.signal) return false
    throw err
  }
}

function refExists(ref) {
  return gitProbe(['rev-parse', '--verify', '--quiet', ref])
}

/** `path` at tree-ish `ref`, or `null` when `ref` doesn't resolve (unborn HEAD, no parent on
 *  a root commit) or `path` is not in that tree. A git error propagates — never read as absent. */
export function readAtTree(ref, path) {
  if (!refExists(ref)) return null
  const listing = git(['ls-tree', ref, '--', path]).toString('utf8')
  if (listing.trim() === '') return null
  return git(['show', `${ref}:${path}`]).toString('utf8')
}

/** `path` in the INDEX, or `null` when it is not staged there. */
function readIndex(path) {
  const listing = git(['ls-files', '--stage', '--', path]).toString('utf8')
  if (listing.trim() === '') return null
  return git(['show', `:${path}`]).toString('utf8')
}

// ---------------------------------------------------------------- reporting

function reportUnit({ path }, offenders, unusedWaivers) {
  if (offenders.length > 0) {
    console.error(
      `✖ decisions-ledger guard (Decisions 86, 413): ${path} was edited outside the allowed shape\n`,
    )
    for (const o of offenders) {
      console.error(`  ${o.detail}`)
      if (o.token !== null) {
        console.error(
          `    → add to the commit message: Ledger-edit-ok: ${o.token} — <why this edit is safe>`,
        )
      }
    }
  }
  if (unusedWaivers.length > 0) {
    console.error(
      `  (note) Ledger-edit-ok waiver(s) matched no finding: ${unusedWaivers.join(', ')}`,
    )
  }
}

function reportProblems(problems) {
  console.error('✖ decisions-ledger guard: unusable Ledger-edit-ok trailer\n')
  for (const p of problems) console.error(`  ${p}`)
  return 1
}

/** Check every ledger; `unitOf(path)` reads the unit of one ledger. */
function runLedgers(unitOf) {
  const results = LEDGERS.map((ledger) => checkUnit({ ...unitOf(ledger.path), ledger }))
  const problems = new Set(results.flatMap((res) => res.problems))
  if (problems.size > 0) return reportProblems(problems)
  results.forEach((res, i) => {
    reportUnit(LEDGERS[i], res.offenders, res.unusedWaivers)
  })
  return results.some((res) => res.offenders.length > 0) ? 1 : 0
}

/** `git merge-base a b`; no common ancestor or any git failure throws (exit 2). */
function mergeBase(a, b) {
  return git(['merge-base', a, b]).toString('utf8').trim()
}

/** Fork point from origin/master. Unresolvable ref or merge-base is a fault (exit 2) — there is
 *  no fallback to HEAD. */
function originMergeBase() {
  if (!refExists(ORIGIN_REF)) {
    throw new Error(`${ORIGIN_REF} does not resolve — run \`git fetch origin\``)
  }
  return mergeBase(ORIGIN_REF, 'HEAD')
}

/** Messages of every non-merge commit in `<ref>..HEAD`. */
function rangeMessages(ref) {
  return git(['log', '--no-merges', '--format=%B%x00', `${ref}..HEAD`])
    .toString('utf8')
    .split('\0')
    .filter((m) => m.trim() !== '')
}

/** One ledger's commit-msg-mode unit: staged INDEX vs the merge-base with origin/master, waived by
 *  the message file and the trailers of every non-merge commit since the merge-base. A commit that
 *  leaves the ledger as HEAD has it (and a first commit) needs no ref. */
function commitMsgUnit(path, messagePath) {
  const newText = readIndex(path)
  const headText = readAtTree('HEAD', path)
  const message = readFileSync(messagePath, 'utf8')
  if (!refExists('HEAD') || headText === newText) {
    return { oldText: headText, newText, messages: [message] }
  }
  const mb = originMergeBase()
  return {
    oldText: readAtTree(mb, path),
    newText,
    messages: [message, ...rangeMessages(mb)],
  }
}

/** HEAD^1 of a merge commit. HEAD without a second parent is a fault (exit 2), never a fallback. */
function mergeParentBase() {
  if (!refExists('HEAD^2^{commit}')) {
    throw new Error(
      'HEAD is not a merge commit (no HEAD^2) — --base-merge-parent needs the pull_request merge checkout',
    )
  }
  return git(['rev-parse', '--verify', 'HEAD^1^{commit}']).toString('utf8').trim()
}

/** The range unit: ledger at `merge-base <ref> HEAD` vs HEAD, waived by the trailers of every
 *  non-merge commit in `<ref>..HEAD`. */
function baseUnit(path, ref) {
  return {
    oldText: readAtTree(mergeBase(ref, 'HEAD'), path),
    newText: readAtTree('HEAD', path),
    messages: rangeMessages(ref),
  }
}

export function main(args) {
  if (args.length === 1 && args[0] === '--base-merge-parent') {
    const ref = mergeParentBase()
    return runLedgers((path) => baseUnit(path, ref))
  } else if (args[0] === '--base' && args.length <= 2) {
    if (!args[1]) {
      console.error('✖ decisions-ledger guard: --base requires a ref')
      return 2
    }
    return runLedgers((path) => baseUnit(path, args[1]))
  } else if (args.length === 1 && !args[0].startsWith('--')) {
    if (refExists('MERGE_HEAD')) return 0
    return runLedgers((path) => commitMsgUnit(path, args[0]))
  } else {
    console.error(
      '✖ decisions-ledger guard: usage: <commit-msg-file> | --base <ref> | --base-merge-parent',
    )
    return 2
  }
}

if (argv[1] && import.meta.url === pathToFileURL(argv[1]).href) {
  try {
    exit(main(argv.slice(2)))
  } catch (err) {
    console.error(`✖ decisions-ledger guard: check could not run — BLOCKING: ${err.message}`)
    exit(2)
  }
}
// Check-id: CHK-DOC-03 — Blocks an edit to an existing decisions or limitations ledger line
