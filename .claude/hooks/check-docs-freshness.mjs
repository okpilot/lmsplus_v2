#!/usr/bin/env node

// Mechanical guard (#2023): every in-app docs page declares the code it `covers`; a branch that
// changes covered code must change the page's `.md` or carry a `Docs-unchanged:` trailer.
//
// Usage:  node .claude/hooks/check-docs-freshness.mjs [--base <ref>]
// Exit:   0 = clean   1 = at least one finding   2 = the check COULD NOT RUN (BLOCKING)
//
// Checks (all run, findings accumulate):
//   1 manifest `apps/web/content/docs/pages.json` is valid; every page has `<slug>.md`, no orphan `.md`
//   2 every `covers` / `exempt.path` glob matches >= 1 tracked file
//   3 every feature file (page.tsx, route.ts, 'use server' module under apps/web) is covered or exempt
//   4 every page covering a changed path has its `.md` in the branch diff or a waiver trailer
//     `Docs-unchanged: <slug> — <reason>`; `migrations` (supabase/migrations/** paths no page covers at HEAD
//     or base) takes the trailer only
//
// Base: default `git merge-base origin/master HEAD` (unresolvable = exit 2, no fallback);
// `--base <ref>` diffs merge-base(<ref>, HEAD)...HEAD. Waivers: non-merge commits in `<base>..HEAD`.
// Demand = HEAD manifest + base manifest (a glob removed on the branch still demands). A waiver line
// outside the last paragraph is a finding; an unusable waiver is dropped once a later commit waives its slug. File contents are
// read from the working tree; CI checks out the commit.

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { argv, chdir, exit } from 'node:process'
import { pathToFileURL } from 'node:url'
import { EMPTY_REASONS, readAtTree, SCISSORS_RE, trailerBlock } from './check-decisions-ledger.mjs'

const MAX_BUFFER = 64 * 1024 * 1024
const ORIGIN_REF = 'origin/master'
const DOCS_DIR = 'apps/web/content/docs/'
const MANIFEST_PATH = `${DOCS_DIR}pages.json`
const MIGRATIONS = 'migrations'
const MIGRATIONS_GLOB = 'supabase/migrations/**'
const MIN_REASON = 20
const SLUG = '[a-z0-9]+(?:-[a-z0-9]+)*'
const SLUG_RE = new RegExp(`^${SLUG}$`)
const SECTIONS = new Set(['start', 'students', 'admin', 'account', 'planned'])
const STATUSES = new Set(['live', 'planned'])
const TRAILER_RE = new RegExp(`^Docs-unchanged:\\s*(${SLUG})(?:\\s*[—:]\\s*|\\s+-\\s+)(.+?)\\s*$`)
const PREFIX = '✖ docs-freshness guard'

// ---------------------------------------------------------------- pure

/** `**` + `/` = zero or more dirs, `**` = anything, `*` = any chars but `/`, `?` = one char but `/`. */
export function globToRegExp(glob) {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') {
        re += '(?:.*/)?'
        i += 2
      } else {
        re += '.*'
        i += 1
      }
    } else if (c === '*') re += '[^/]*'
    else if (c === '?') re += '[^/]'
    else re += c.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')
  }
  return new RegExp(`^${re}$`)
}

const isString = (v) => typeof v === 'string'
const isStringArray = (v) => Array.isArray(v) && v.every(isString)

function pageErrors(page, i, seen) {
  const where = `pages[${i}]`
  if (typeof page !== 'object' || page === null) return [`${where} is not an object`]
  const errors = []
  for (const f of ['slug', 'title', 'section', 'status']) {
    if (!isString(page[f])) errors.push(`${where}.${f} must be a string`)
  }
  if (!Array.isArray(page.issues) || !page.issues.every(Number.isInteger)) {
    errors.push(`${where}.issues must be an array of integers`)
  }
  if (!isStringArray(page.covers)) errors.push(`${where}.covers must be an array of strings`)
  if (isString(page.slug)) {
    if (!SLUG_RE.test(page.slug)) errors.push(`${where}.slug "${page.slug}" is not a valid slug`)
    if (page.slug === MIGRATIONS) errors.push(`slug "${MIGRATIONS}" is reserved`)
    if (seen.has(page.slug)) errors.push(`duplicate slug "${page.slug}" (slugs must be unique)`)
    seen.add(page.slug)
  }
  if (isString(page.section) && !SECTIONS.has(page.section)) {
    errors.push(`${where}.section "${page.section}" is not one of ${[...SECTIONS].join(', ')}`)
  }
  if (isString(page.status) && !STATUSES.has(page.status)) {
    errors.push(`${where}.status "${page.status}" is not live or planned`)
  }
  if (page.status === 'live' && Array.isArray(page.covers) && page.covers.length === 0) {
    errors.push(`${where} ("${page.slug}") is live and needs at least one covers glob`)
  }
  return errors
}

function exemptErrors(entry, i) {
  const where = `exempt[${i}]`
  if (typeof entry !== 'object' || entry === null) return [`${where} is not an object`]
  const errors = []
  if (!isString(entry.path)) errors.push(`${where}.path must be a string`)
  if (!isString(entry.reason) || entry.reason.replace(/\s/g, '').length < MIN_REASON) {
    errors.push(`${where}.reason must be a string of at least ${MIN_REASON} characters`)
  }
  return errors
}

/** Parse + validate manifest text. `{manifest, errors}`; `manifest` is null when unusable. */
export function parseManifest(text) {
  let data
  try {
    data = JSON.parse(text)
  } catch (err) {
    return { manifest: null, errors: [`${MANIFEST_PATH} is not valid JSON: ${err.message}`] }
  }
  if (typeof data !== 'object' || data === null) {
    return { manifest: null, errors: [`${MANIFEST_PATH} must be an object`] }
  }
  if (!Array.isArray(data.pages) || !Array.isArray(data.exempt)) {
    return { manifest: null, errors: [`${MANIFEST_PATH} needs "pages" and "exempt" arrays`] }
  }
  const seen = new Set()
  const errors = [
    ...data.pages.flatMap((p, i) => pageErrors(p, i, seen)),
    ...data.exempt.flatMap(exemptErrors),
  ]
  return { manifest: data, errors }
}

const isTestPath = (p) =>
  /\.(?:test|spec)\./.test(p.split('/').pop()) || p.startsWith('apps/web/e2e/')

/** First non-blank, non-comment line of a source file (`//` lines and block comments skipped). */
function firstCodeLine(text) {
  let inBlock = false
  for (const raw of text.split('\n')) {
    let line = raw.replace(/\r$/, '').trim()
    if (inBlock) {
      const end = line.indexOf('*/')
      if (end === -1) continue
      inBlock = false
      line = line.slice(end + 2).trim()
    }
    while (line.startsWith('/*')) {
      const end = line.indexOf('*/', 2)
      if (end === -1) {
        inBlock = true
        line = ''
        break
      }
      line = line.slice(end + 2).trim()
    }
    if (line === '' || line.startsWith('//')) continue
    return line
  }
  return ''
}

const isUseServer = (text) => /^(['"])use server\1/.test(firstCodeLine(text))

/** Tracked feature files: app pages, route handlers, 'use server' modules under apps/web. */
export function featureFiles(paths, readText) {
  return paths.filter((p) => {
    if (/^apps\/web\/app\/(?:.*\/)?(?:page|route)\.(?:ts|tsx|js|jsx)$/.test(p)) return true
    if (
      !p.startsWith('apps/web/') ||
      !/\.(?:ts|tsx|js|jsx|mts|mjs|cts|cjs)$/.test(p) ||
      isTestPath(p)
    )
      return false
    return isUseServer(readText(p))
  })
}

/** Base-manifest pages that are objects with a string slug; `covers` keeps its string entries. */
function sanitisePages(manifest) {
  return (Array.isArray(manifest?.pages) ? manifest.pages : [])
    .filter((p) => typeof p === 'object' && p !== null && isString(p.slug))
    .map((p) => ({
      slug: p.slug,
      covers: Array.isArray(p.covers) ? p.covers.filter(isString) : [],
    }))
}

/** Slugs (plus `migrations`) whose `.md` or waiver the changed `paths` demand. */
export function requiredPages(manifest, paths, withMigrations = true) {
  const required = new Set()
  const covers = sanitisePages(manifest).map((p) => ({
    slug: p.slug,
    res: p.covers.map(globToRegExp),
  }))
  const migrations = globToRegExp(MIGRATIONS_GLOB)
  for (const path of paths) {
    if (isTestPath(path) || path.startsWith(DOCS_DIR)) continue
    const hits = covers.filter((c) => c.res.some((re) => re.test(path)))
    for (const h of hits) required.add(h.slug)
    if (withMigrations && hits.length === 0 && migrations.test(path)) required.add(MIGRATIONS)
  }
  return required
}

/** Lines of `message` outside `trailerBlock(message)`, after the same scissors cut and `#` drop. */
function outsideTrailerLines(message) {
  const lines = message.split('\n')
  const cut = lines.findIndex((line) => SCISSORS_RE.test(line))
  const kept = (cut === -1 ? lines : lines.slice(0, cut)).filter((line) => !line.startsWith('#'))
  while (kept.length > 0 && kept[kept.length - 1] === '') kept.pop()
  return kept.slice(0, kept.length - trailerBlock(message).length)
}

function outsideTrailerProblems(message) {
  return outsideTrailerLines(message)
    .map((line) => TRAILER_RE.exec(line))
    .filter(Boolean)
    .map((m) => ({
      slug: m[1],
      text: `Docs-unchanged: ${m[1]} is not in the trailer paragraph (put it next to Co-Authored-By)`,
    }))
}

/** `Docs-unchanged:` trailers of one message. An unusable waiver is a problem (`{slug, text}`), never a waiver. */
export function parseDocsWaivers(message) {
  const waivers = new Map()
  const problems = outsideTrailerProblems(message)
  for (const line of trailerBlock(message)) {
    const m = TRAILER_RE.exec(line)
    if (!m) {
      if (/^Docs-unchanged\b/i.test(line)) {
        problems.push({
          slug: null,
          text: `Docs-unchanged line is malformed: "${line}" (want "Docs-unchanged: <slug> — <reason>")`,
        })
      }
      continue
    }
    const [, slug, reason] = m
    const bare = reason
      .toLowerCase()
      .replace(/[^a-z ]/g, '')
      .trim()
    if (reason.replace(/\s/g, '').length < MIN_REASON || EMPTY_REASONS.has(bare)) {
      problems.push({
        slug,
        text: `Docs-unchanged(${slug}): the reason must say why the page stays true (>= ${MIN_REASON} chars, not a bare "${reason}")`,
      })
      continue
    }
    waivers.set(slug, reason)
  }
  return { waivers, problems }
}

/** Required slug -> the changed paths that demand it. */
function demandMap(manifest, paths, withMigrations = true) {
  const demands = new Map()
  for (const path of paths) {
    for (const slug of requiredPages(manifest, [path], withMigrations)) {
      if (!demands.has(slug)) demands.set(slug, [])
      demands.get(slug).push(path)
    }
  }
  return demands
}

function collectWaivers(messages) {
  const waivers = new Map()
  const problems = []
  for (const message of messages) {
    const parsed = parseDocsWaivers(message)
    for (const [slug, reason] of parsed.waivers) waivers.set(slug, reason)
    problems.push(...parsed.problems)
  }
  const open = problems.filter((p) => p.slug === null || !waivers.has(p.slug))
  return { waivers, problems: open.map((p) => p.text) }
}

function unknownWaiverFindings(waivers, manifest, baseManifest) {
  const known = new Set([...manifest.pages, ...sanitisePages(baseManifest)].map((p) => p.slug))
  return [...waivers.keys()]
    .filter((slug) => !known.has(slug) && slug !== MIGRATIONS)
    .map(
      (slug) => `Docs-unchanged names unknown page "${slug}" (not a page slug nor "${MIGRATIONS}")`,
    )
}

/** HEAD demand plus base-manifest page demand; a `migrations` path a base page demands is removed from it. */
function mergedDemands(manifest, baseManifest, changed) {
  const demands = demandMap(manifest, changed)
  const covered = new Set()
  for (const [slug, paths] of demandMap(baseManifest ?? { pages: [] }, changed, false)) {
    demands.set(slug, [...new Set([...(demands.get(slug) ?? []), ...paths])])
    for (const path of paths) covered.add(path)
  }
  const left = (demands.get(MIGRATIONS) ?? []).filter((path) => !covered.has(path))
  if (left.length > 0) demands.set(MIGRATIONS, left)
  else demands.delete(MIGRATIONS)
  return demands
}

function staleFinding(slug, paths, slugs) {
  if (slug !== MIGRATIONS && !slugs.has(slug)) {
    return `page ${slug} was removed from the manifest: delete or update \`${slug}.md\`, or add trailer \`Docs-unchanged: ${slug} — <reason>\``
  }
  const remedy =
    slug === MIGRATIONS
      ? `add a commit trailer "Docs-unchanged: ${MIGRATIONS} — <reason>", or add the migration to a page's covers`
      : `update ${DOCS_DIR}${slug}.md, or add a commit trailer "Docs-unchanged: ${slug} — <reason>"`
  return `page "${slug}" is stale: ${paths.join(', ')} changed — ${remedy}`
}

function checkChange({ manifest, baseManifest, changed, messages }) {
  const { waivers, problems } = collectWaivers(messages)
  const findings = [...problems, ...unknownWaiverFindings(waivers, manifest, baseManifest)]
  const changedSet = new Set(changed)
  const slugs = new Set(manifest.pages.map((p) => p.slug))
  for (const [slug, paths] of mergedDemands(manifest, baseManifest, changed)) {
    const updated = slug !== MIGRATIONS && changedSet.has(`${DOCS_DIR}${slug}.md`)
    if (updated || waivers.has(slug)) continue
    findings.push(staleFinding(slug, paths, slugs))
  }
  return findings
}

// ---------------------------------------------------------------- git-facing

function git(args) {
  return execFileSync('git', args, { maxBuffer: MAX_BUFFER }).toString('utf8')
}

function refExists(ref) {
  try {
    git(['rev-parse', '--verify', '--quiet', ref])
    return true
  } catch (err) {
    if (err.status === 1 && !err.signal) return false
    throw err
  }
}

function originMergeBase() {
  if (!refExists(ORIGIN_REF)) {
    throw new Error(`${ORIGIN_REF} does not resolve — run \`git fetch origin\``)
  }
  return git(['merge-base', ORIGIN_REF, 'HEAD']).trim()
}

function rangeMessages(ref) {
  return git(['log', '--no-merges', '--format=%B%x00', `${ref}..HEAD`])
    .split('\0')
    .filter((m) => m.trim() !== '')
}

/** Changed paths of `<base>...HEAD`, both sides of a rename or copy. */
function changedPaths(base) {
  const tokens = git(['diff', '--name-status', '-M', '-z', `${base}...HEAD`]).split('\0')
  const paths = []
  for (let i = 0; i < tokens.length && tokens[i] !== ''; ) {
    const status = tokens[i][0]
    const n = status === 'R' || status === 'C' ? 2 : 1
    paths.push(...tokens.slice(i + 1, i + 1 + n))
    i += 1 + n
  }
  return paths
}

const trackedFiles = () => git(['ls-files', '-z']).split('\0').filter(Boolean)

function structureFindings(manifest, tracked) {
  const findings = []
  const slugs = new Set(manifest.pages.map((p) => p.slug))
  const mds = new Set(tracked.filter((p) => /^apps\/web\/content\/docs\/.+\.md$/.test(p)))
  for (const slug of slugs) {
    if (!mds.has(`${DOCS_DIR}${slug}.md`)) {
      findings.push(`page "${slug}" has no ${DOCS_DIR}${slug}.md (missing)`)
    }
  }
  for (const md of mds) {
    if (!slugs.has(md.slice(DOCS_DIR.length, -3))) {
      findings.push(`${md} has no manifest entry (orphan)`)
    }
  }
  return findings
}

function globFindings(manifest, tracked) {
  const globs = [
    ...manifest.pages.flatMap((p) => p.covers.map((g) => ({ g, owner: `page "${p.slug}"` }))),
    ...manifest.exempt.map((e) => ({ g: e.path, owner: 'exempt' })),
  ]
  return globs
    .map((entry) => ({ ...entry, re: globToRegExp(entry.g) }))
    .filter(({ re }) => !tracked.some((t) => re.test(t)))
    .map(({ g, owner }) => `stale glob in ${owner}: "${g}" matches no tracked file`)
}

function coverageFindings(manifest, tracked) {
  const res = [
    ...manifest.pages.flatMap((p) => p.covers),
    ...manifest.exempt.map((e) => e.path),
  ].map(globToRegExp)
  const read = (p) => readFileSync(p, 'utf8')
  return featureFiles(tracked, read)
    .filter((f) => !res.some((re) => re.test(f)))
    .map((f) => `feature file ${f} is covered by no page and no exempt entry in ${MANIFEST_PATH}`)
}

function argsError(args) {
  if (args.length > 0 && !(args[0] === '--base' && args[1] && args.length === 2)) {
    return `${PREFIX}: usage: [--base <ref>]`
  }
  if (args[0] === '--base' && args[1].startsWith('-')) {
    return `${PREFIX}: --base value must be a ref, not an option: ${args[1]}`
  }
  return null
}

function readBaseManifest(base) {
  const baseText = readAtTree(base, MANIFEST_PATH)
  const baseManifest = baseText === null ? null : parseManifest(baseText).manifest
  if (baseText !== null && baseManifest === null) {
    throw new Error(`${MANIFEST_PATH} at the base commit is unusable (not JSON or wrong shape)`)
  }
  return baseManifest
}

export function main(args) {
  const usage = argsError(args)
  if (usage) {
    console.error(usage)
    return 2
  }
  chdir(git(['rev-parse', '--show-toplevel']).trim())
  const explicit = args[0] === '--base'
  const base = explicit ? git(['merge-base', args[1], 'HEAD']).trim() : originMergeBase()
  const messages = rangeMessages(explicit ? args[1] : base)
  const { manifest, errors } = parseManifest(readFileSync(MANIFEST_PATH, 'utf8'))
  const findings = [...errors]
  const baseManifest = readBaseManifest(base)
  if (manifest && errors.length === 0) {
    const tracked = trackedFiles()
    findings.push(
      ...structureFindings(manifest, tracked),
      ...globFindings(manifest, tracked),
      ...coverageFindings(manifest, tracked),
      ...checkChange({ manifest, baseManifest, changed: changedPaths(base), messages }),
    )
  }
  if (findings.length === 0) return 0
  console.error(`${PREFIX}: in-app docs are out of date or the manifest is invalid\n`)
  for (const f of findings) console.error(`  ${f}`)
  return 1
}

if (argv[1] && import.meta.url === pathToFileURL(argv[1]).href) {
  try {
    exit(main(argv.slice(2)))
  } catch (err) {
    console.error(`${PREFIX}: check could not run — BLOCKING: ${err.message}`)
    exit(2)
  }
}
