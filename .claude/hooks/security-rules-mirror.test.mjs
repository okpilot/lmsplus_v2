// #1288(a): security-auditor.md suppression 12 <-> .github/review/security-rules.md migrations sections.
// Exact-fact tokens only; each anchor is pinned to the `## supabase/migrations/**/*.sql` section.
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

/** Text of the `## <heading>` section, up to the next `## ` heading (or end of file). */
export function sectionOf(md, heading) {
  const lines = md.split('\n')
  const start = lines.findIndex((l) => l.trimEnd() === heading)
  if (start === -1) throw new Error(`no section ${heading}`)
  let end = start + 1
  while (end < lines.length && !/^## /.test(lines[end])) end++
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

test('every anchor fact of suppression 12 appears in the security-rules.md migrations/**/*.sql section', () => {
  const missing = missingAnchor(sectionOf(rules, HEADING))
  assert.equal(missing, null, `security-rules.md ${HEADING} lacks anchor token ${missing}`)
})

test('every anchor fact appears in security-auditor.md suppression 12', () => {
  const i = auditor.indexOf('12. **Do NOT flag the `question-images`')
  assert.notEqual(i, -1, 'suppression 12 not found')
  const sec = suppressionSection(auditor, i)
  const missing = ANCHORS.find((a) => !hasAnchor(sec, a))
  assert.equal(missing, undefined, `suppression 12 lacks anchor token ${missing}`)
})

test('a redacted issue number in the section is reported by name', () => {
  const sec = sectionOf(rules, HEADING)
  const mutated = rules.replace(sec, sec.replaceAll('#1282', 'REDACTED'))
  assert.equal(missingAnchor(sectionOf(mutated, HEADING)), '#1282')
})

test('a removed migration id is reported by name', () => {
  const mutated = sectionOf(rules, HEADING).replaceAll('20260324000055', 'X')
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
  const md = '## a\nx\n## b\n#814 elsewhere\n'
  assert.doesNotMatch(sectionOf(md, '## a'), /#814/)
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
