// #1288(a): the `question-images` exception of R-ORG-03 stands once. Its facts are in docs/security.md
// §13, its review limits are in R-ORG-03, and both reviewer files point to R-ORG-03.
// Exact-fact tokens only; each anchor is pinned to its section.
import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const ANCHORS = [
  '20260410000009',
  '20260324000053',
  '20260324000055',
  'question_images_public_read',
  '#814',
  '#1282',
]
const HEADING = '## `supabase/migrations/**/*.sql`'
const HOME = '### Accepted exception: `question-images` storage bucket is public-read (Decision 69)'
const RULE = '### R-ORG-03 Stored files are private to their organisation'
const RULE_FILE = '.claude/skills/security/organisation-rules.md'

/** Text of the `heading` section, up to the next heading of the same or a higher level (or end of file). */
export function sectionOf(md, heading) {
  const lines = md.split('\n')
  const start = lines.findIndex((l) => l.trimEnd() === heading)
  if (start === -1) throw new Error(`no section ${heading}`)
  const level = heading.match(/^#+/)[0].length
  const next = new RegExp(`^#{1,${level}} `)
  let end = start + 1
  while (end < lines.length && !next.test(lines[end])) end++
  return lines.slice(start, end).join('\n')
}

/** First anchor missing from `block`, or null. */
export function missingAnchor(block) {
  return ANCHORS.find((a) => !hasAnchor(block, a)) ?? null
}

/** `a` occurs in `text`, not inside a longer number (`#814` vs `#8142`, `20260410000009` vs `120260410000009`) nor after a second `#`. */
function hasAnchor(text, a) {
  return new RegExp(`(?<![\\d#])${a}(?!\\d)`).test(text)
}

/** Text from `start` to the next numbered suppression heading (or end of file). */
export function suppressionSection(md, start) {
  const bodyAt = md.indexOf('\n', start) + 1
  const next = bodyAt === 0 ? -1 : md.slice(bodyAt).search(/^\d+\. \*\*/m)
  return next === -1 ? md.slice(start) : md.slice(start, bodyAt + next)
}

const rules = readFileSync(join(ROOT, '.github/review/security-rules.md'), 'utf8')
const auditor = readFileSync(join(ROOT, '.claude/agents/security-auditor.md'), 'utf8')
const reference = readFileSync(join(ROOT, 'docs/security.md'), 'utf8')
const orgRules = readFileSync(join(ROOT, RULE_FILE), 'utf8')

/** `text` names R-ORG-03 and its file. */
function pointsToRule(text) {
  return /\bR-ORG-03\b/.test(text) && text.includes(RULE_FILE)
}

test('every anchor fact of the exception appears in its section of docs/security.md', () => {
  const missing = missingAnchor(sectionOf(reference, HOME))
  assert.equal(missing, null, `docs/security.md ${HOME} lacks anchor token ${missing}`)
})

test('R-ORG-03 names the store, the section with the facts, the end condition and its issues', () => {
  const rule = sectionOf(orgRules, RULE)
  for (const text of ['`question-images`', '`docs/security.md` §13', 'second organisation']) {
    assert.ok(rule.includes(text), `R-ORG-03 lacks ${text}`)
  }
  for (const a of ['#814', '#1282']) assert.ok(hasAnchor(rule, a), `R-ORG-03 lacks ${a}`)
})

test('security-auditor.md suppression 12 points to R-ORG-03 and to docs/security.md §13', () => {
  const i = auditor.indexOf('12. **Do NOT flag the `question-images`')
  assert.notEqual(i, -1, 'suppression 12 not found')
  const sec = suppressionSection(auditor, i)
  assert.ok(pointsToRule(sec), 'suppression 12 does not point to R-ORG-03')
  assert.ok(sec.includes('`docs/security.md` §13'), 'suppression 12 does not name §13')
})

test('the security-rules.md migrations/**/*.sql section points to R-ORG-03', () => {
  const line = sectionOf(rules, HEADING)
    .split('\n')
    .find((l) => l.startsWith('- R-ORG-03,'))
  assert.ok(line && pointsToRule(line), `security-rules.md ${HEADING} does not point to R-ORG-03`)
})

test('neither reviewer file holds a copy of the facts of the exception', () => {
  for (const [name, text] of [
    ['security-auditor.md', auditor],
    ['security-rules.md', rules],
  ]) {
    const copy = ANCHORS.find((a) => hasAnchor(text, a))
    assert.equal(copy, undefined, `${name} holds a copy of ${copy}`)
  }
})

test('a redacted issue number in the section is reported by name', () => {
  const sec = sectionOf(reference, HOME)
  const mutated = reference.replace(sec, () => sec.replaceAll('#1282', 'REDACTED'))
  assert.equal(missingAnchor(sectionOf(mutated, HOME)), '#1282')
})

test('a removed migration id is reported by name', () => {
  const mutated = sectionOf(reference, HOME).replaceAll('20260324000055', 'X')
  assert.equal(missingAnchor(mutated), '20260324000055')
})

test('an anchor present only in the sibling `supabase/migrations/*.sql` section does not satisfy it', () => {
  const md = [
    '## `supabase/migrations/**/*.sql`',
    'body 20260410000009',
    '## `supabase/migrations/*.sql`',
    '#1282 is here',
    '',
  ].join('\n')
  const sec = sectionOf(md, HEADING)
  assert.equal(hasAnchor(sec, '20260410000009'), true)
  assert.equal(hasAnchor(sec, '#1282'), false)
})

test('a section stops at the next heading', () => {
  const md = '## a\nx\n### c\ny\n## b\n#814 elsewhere\n'
  assert.doesNotMatch(sectionOf(md, '## a'), /#814/)
  assert.match(sectionOf(md, '## a'), /y/)
  assert.doesNotMatch(sectionOf(md, '### c'), /#814/)
})

test('an anchor present only in a later suppression is reported missing', () => {
  const md = '12. **Do NOT flag A**\nbody 20260410000009\n13. **Do NOT flag B**\n#1282 is here\n'
  const sec = suppressionSection(md, 0)
  assert.equal(hasAnchor(sec, '20260410000009'), true)
  assert.equal(hasAnchor(sec, '#1282'), false)
  assert.equal(
    ANCHORS.find((a) => !hasAnchor(sec, a)),
    '20260324000053',
  )
})

test('an anchor followed by more digits does not satisfy it', () => {
  assert.equal(hasAnchor('see #8142', '#814'), false)
  assert.equal(hasAnchor('see #814.', '#814'), true)
})

test('an anchor preceded by more digits does not satisfy it', () => {
  assert.equal(hasAnchor('x 120260410000009 y', '20260410000009'), false)
  assert.equal(hasAnchor('x 20260410000009 y', '20260410000009'), true)
})

test('a doubled # does not satisfy an issue anchor', () => {
  assert.equal(hasAnchor('see ##814', '#814'), false)
})
