// Run: node --test .claude/hooks/check-suppressions.test.mjs
// Plan #2282 PR 2, D3, acceptance 1-11: the count of each kind of suppression equals its limit.
import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { check, ROOT, run, withRepo } from './check-suppressions.testkit.mjs'

const ANY = 'lint/suspicious/noExplicitAny'
const NON_NULL = 'lint/style/noNonNullAssertion'
const TS = '@ts-expect-error'

const ignore = (rule = ANY) => `// biome-ignore ${rule}: reason\nexport const a = 1\n`
const times = (n, rule = ANY) => ignore(rule).repeat(n)

const output = (r) => `${r.stdout}${r.stderr}`
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
const names = (r, text) => assert.match(output(r), new RegExp(escaped(text)))

function passes(r) {
  assert.equal(r.status, 0, output(r))
  return r
}
function blocks(r) {
  assert.equal(r.status, 1, output(r))
  assert.doesNotMatch(output(r), /Cannot find module|MODULE_NOT_FOUND/)
  return r
}
/** Exit 0 and one line that holds the total. */
function passesWithTotal(r, total) {
  passes(r)
  const lines = output(r).trim().split('\n')
  assert.equal(lines.length, 1, output(r))
  assert.match(lines[0], new RegExp(`\\b${total}\\b`))
}

// CONTROL: green
// GROUP: check-suppressions-always-blocks
test('passes and prints one line with the total when each count equals its limit', () => {
  const tracked = {
    'src/a.ts': ignore(),
    'src/b.tsx': ignore(),
    'src/c.mts': ignore(),
    'src/d.cts': ignore(),
    'src/e.js': ignore(),
    'src/f.jsx': ignore(),
    'src/g.mjs': ignore(),
    'src/h.cjs': 'const a = 1 // biome-ignore lint/suspicious/noExplicitAny: reason\n',
    'src/i.css': `/* biome-ignore ${NON_NULL}: reason */\na { color: red; }\n`,
    'src/j.ts': `// ${TS}: reason\nexport const a: string = 1\n`,
  }
  const limits = { [ANY]: 8, [NON_NULL]: 1, [TS]: 1 }
  const untracked = { 'src/untracked.ts': ignore() }
  withRepo({ tracked, untracked, limits }, ({ dir }) => passesWithTotal(run(dir), 10))
})

// CONTROL: red
// GROUP: check-suppressions-always-passes
test('fails with both numbers and each file when one kind has more places than its limit', () => {
  const tracked = { 'src/alpha.ts': times(4), 'src/beta.ts': times(3) }
  const r = blocks(check(tracked, { [ANY]: 6 }))
  names(r, ANY)
  assert.match(output(r), /\b7\b/)
  assert.match(output(r), /\b6\b/)
  assert.match(output(r), /src\/alpha\.ts.*\b4\b/)
  assert.match(output(r), /src\/beta\.ts.*\b3\b/)
})

// GROUP: check-suppressions-always-passes
test('fails and names the kind and the file when a kind has no limit', () => {
  const tracked = { 'src/alpha.ts': ignore(), 'src/beta.ts': ignore(NON_NULL) }
  const r = blocks(check(tracked, { [ANY]: 1 }))
  names(r, NON_NULL)
  names(r, 'src/beta.ts')
})

// GROUP: check-suppressions-always-passes
test('fails on a count below its limit until the update command lowers that limit only', () => {
  const tracked = { 'src/alpha.ts': times(2), 'src/beta.ts': ignore(NON_NULL) }
  const cases = [
    // one place less
    [
      { [ANY]: 3, [NON_NULL]: 1 },
      { [ANY]: 2, [NON_NULL]: 1 },
    ],
    // a kind without a place
    [
      { [ANY]: 2, [NON_NULL]: 1, [TS]: 1 },
      { [ANY]: 2, [NON_NULL]: 1 },
    ],
  ]
  for (const [before, after] of cases) {
    withRepo({ tracked, limits: before }, (repo) => {
      names(blocks(run(repo.dir)), '--update')
      passes(run(repo.dir, '--update'))
      assert.deepEqual(repo.limits(), after)
      passes(run(repo.dir))
    })
  }
})

// GROUP: check-suppressions-always-passes
test('writes nothing on update when a limit would have to rise or a kind be added', () => {
  const cases = [
    // one place more, next to a limit that could be lowered
    [{ 'src/alpha.ts': times(2) }, { [ANY]: 1, [TS]: 1 }, ANY],
    // a new kind, next to a limit that could be lowered
    [{ 'src/alpha.ts': ignore() + ignore(NON_NULL) }, { [ANY]: 2 }, NON_NULL],
  ]
  for (const [tracked, limits, needed] of cases) {
    withRepo({ tracked, limits }, (repo) => {
      const before = repo.raw()
      names(blocks(run(repo.dir, '--update')), needed)
      assert.equal(repo.raw(), before)
    })
  }
})

// GROUP: check-suppressions-always-passes
test('refuses a directive that switches ESLint or type checks off and names file and line', () => {
  const directives = [
    '// eslint-disable-next-line no-console',
    '/* eslint-disable */',
    '// @ts-nocheck',
  ]
  for (const directive of directives) {
    const tracked = {
      'src/alpha.ts': `export const a = 1\n\n${directive}\nexport const b = 2\n`,
      'src/beta.ts': ignore(),
    }
    const r = blocks(check(tracked, { [ANY]: 1 }))
    assert.match(output(r), /src\/alpha\.ts\W+(line\W+)?3\b/)
  }
})

// GROUP: check-suppressions-always-blocks
test('passes when a comment or a string only names a directive', () => {
  const tracked = {
    'src/alpha.ts': [
      "export const a = 'eslint-disable @ts-nocheck'",
      "export const b = '// eslint-disable'",
      '// This file has no eslint-disable and no @ts-nocheck.',
      `// A reviewer refuses ${TS} and biome-ignore ${NON_NULL}: without a reason.`,
      '/* Do not add eslint-disable here. */',
      '',
    ].join('\n'),
    'src/beta.ts': ignore(),
  }
  passesWithTotal(check(tracked, { [ANY]: 1 }), 1)
})

// GROUP: check-suppressions-always-passes
test('counts each rule of one comment as its own kind', () => {
  const tracked = {
    'src/alpha.ts': `// biome-ignore ${ANY} ${NON_NULL}: reason\nexport const a = 1\n`,
  }
  passesWithTotal(check(tracked, { [ANY]: 1, [NON_NULL]: 1 }), 2)
  names(blocks(check(tracked, { [ANY]: 1 })), NON_NULL)
})

// GROUP: check-suppressions-always-passes
test('counts a file-wide and a range suppression apart from a one-line suppression', () => {
  const all = { 'src/alpha.ts': `// biome-ignore-all ${ANY}: reason\nexport const a = 1\n` }
  names(blocks(check(all, { [ANY]: 1 })), `-all ${ANY}`)
  passesWithTotal(check(all, { [`-all ${ANY}`]: 1 }), 1)

  const start = `// biome-ignore-start ${ANY}: reason\nexport const a = 1\n`
  const end = `// biome-ignore-end ${ANY}: reason\n`
  const limits = { [`-start ${ANY}`]: 1 }
  passesWithTotal(check({ 'src/alpha.ts': start + end }, limits), 1)
  names(blocks(check({ 'src/alpha.ts': start }, limits)), 'src/alpha.ts')
  // an end in another file does not close the range
  names(blocks(check({ 'src/alpha.ts': start, 'src/beta.ts': end }, limits)), 'src/alpha.ts')
})

// GROUP: check-suppressions-always-blocks
test('counts a directive in a real comment only, not in a string, pattern or screen text', () => {
  const fake = `biome-ignore ${NON_NULL}: reason`
  const notComments = {
    'src/strings.ts': [
      `export const a = '// ${fake}'`,
      `export const b = "/* ${TS} */"`,
      'export const c = `',
      `// ${fake}`,
      `\${a} /* eslint-disable */`,
      '`',
      `export const d = /\\/\\* ${TS} \\*\\//`,
      'export const e = /[//] @ts-nocheck/',
      '',
    ].join('\n'),
    'src/text.tsx': `export const A = () => (\n  <p>\n    // ${fake}\n  </p>\n)\n`,
    'src/strings.css': `a::after { content: "/* ${fake} */"; }\nb::after { content: '/* ${TS} */'; }\n`,
    'src/real.ts': ignore(),
  }
  passesWithTotal(check(notComments, { [ANY]: 1 }), 1)

  const jsx = {
    'src/alpha.tsx': `export const A = () => (\n  <p>\n    {/* ${fake} */}\n  </p>\n)\n`,
  }
  passesWithTotal(check(jsx, { [NON_NULL]: 1 }), 1)
  const css = { 'src/alpha.css': `a::after { content: "x"; }\n/* ${fake} */\nb { color: red; }\n` }
  passesWithTotal(check(css, { [NON_NULL]: 1 }), 1)
})

// GROUP: check-suppressions-always-passes
test('exits with the cannot-run code on broken limits, arguments or files', () => {
  const tracked = { 'src/alpha.ts': ignore() }
  const limits = { [ANY]: 1 }
  passes(check(tracked, limits))

  const broken = [
    ['no limits file', tracked, null],
    ['limits file that is not JSON', tracked, '{not json'],
    ['limit of 0', tracked, { [ANY]: 1, [TS]: 0 }],
    ['limit of -1', tracked, { [ANY]: 1, [TS]: -1 }],
    ['limit of 1.5', tracked, { [ANY]: 1.5 }],
    ['limit as text', tracked, { [ANY]: '3' }],
    ['unknown argument', tracked, limits, '--bogus'],
    ['no tracked source file', { 'README.md': 'x\n' }, limits],
    ['file that does not parse', { ...tracked, 'src/bad.ts': 'export const = {\n' }, limits],
  ]
  for (const [label, files, data, ...args] of broken) {
    const r = check(files, data, ...args)
    assert.equal(r.status, 2, `${label}: ${output(r)}`)
  }
})

test('passes on this repository', () => {
  passes(run(ROOT))
})
