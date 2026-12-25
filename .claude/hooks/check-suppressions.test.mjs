// Run: node --test .claude/hooks/check-suppressions.test.mjs
// Plan #2282 PR 2, D3, acceptance 1-11: the count of each kind of suppression equals its limit.
import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { join } from 'node:path'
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
// GROUP: check-suppressions-always-blocks, check-suppressions-untracked-files
// GROUP: check-suppressions-files-ts, check-suppressions-files-tsx, check-suppressions-files-mts
// GROUP: check-suppressions-files-cts, check-suppressions-files-js, check-suppressions-files-jsx
// GROUP: check-suppressions-files-mjs, check-suppressions-files-cjs, check-suppressions-files-css
// GROUP: check-suppressions-filter-biome, check-suppressions-ts-expect-lost
// GROUP: check-suppressions-css-ignored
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
// GROUP: check-suppressions-always-passes, check-suppressions-above-allowed
test('fails with both numbers and each file when one kind has more places than its limit', () => {
  const tracked = { 'src/alpha.ts': times(4), 'src/beta.ts': times(3) }
  const r = blocks(check(tracked, { [ANY]: 6 }))
  names(r, ANY)
  assert.match(output(r), /\b7\b/)
  assert.match(output(r), /\b6\b/)
  assert.match(output(r), /src\/alpha\.ts.*\b4\b/)
  assert.match(output(r), /src\/beta\.ts.*\b3\b/)
})

// GROUP: check-suppressions-always-passes, check-suppressions-kind-without-limit
test('fails and names the kind and the file when a kind has no limit', () => {
  const tracked = { 'src/alpha.ts': ignore(), 'src/beta.ts': ignore(NON_NULL) }
  const r = blocks(check(tracked, { [ANY]: 1 }))
  names(r, NON_NULL)
  names(r, 'src/beta.ts')
})

// GROUP: check-suppressions-always-passes, check-suppressions-below-allowed
// GROUP: check-suppressions-update-keeps-limit, check-suppressions-update-keeps-empty-kind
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

// GROUP: check-suppressions-always-passes, check-suppressions-update-raises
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

// GROUP: check-suppressions-always-passes, check-suppressions-filter-eslint
// GROUP: check-suppressions-eslint-allowed, check-suppressions-nocheck-allowed
// GROUP: check-suppressions-nocheck-line
test('refuses a directive that switches ESLint or type checks off and names file and line', () => {
  const code = 'export const a = 1'
  const directives = [
    [code, '// eslint-disable-next-line no-console'],
    [code, '/* eslint-disable */'],
    // it works before the first statement only
    ['', '// @ts-nocheck'],
  ]
  for (const [before, directive] of directives) {
    const tracked = {
      'src/alpha.ts': `${before}\n\n${directive}\nexport const b = 2\n`,
      'src/beta.ts': ignore(),
    }
    const r = blocks(check(tracked, { [ANY]: 1 }))
    assert.match(output(r), /src\/alpha\.ts\W+(line\W+)?3\b/)
  }
})

// GROUP: check-suppressions-always-blocks, check-suppressions-named-eslint
// GROUP: check-suppressions-named-biome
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

// GROUP: check-suppressions-always-passes, check-suppressions-first-category-only
test('counts each rule of one comment as its own kind', () => {
  const tracked = {
    'src/alpha.ts': `// biome-ignore ${ANY} ${NON_NULL}: reason\nexport const a = 1\n`,
  }
  passesWithTotal(check(tracked, { [ANY]: 1, [NON_NULL]: 1 }), 2)
  names(blocks(check(tracked, { [ANY]: 1 })), NON_NULL)
})

// GROUP: check-suppressions-always-passes, check-suppressions-form-lost
// GROUP: check-suppressions-end-counted, check-suppressions-open-range-allowed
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

// GROUP: check-suppressions-always-blocks, check-suppressions-screen-text
// GROUP: check-suppressions-css-double-quotes
// GROUP: check-suppressions-css-strings-counted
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

// GROUP: check-suppressions-always-passes, check-suppressions-parse-errors-ignored
// GROUP: check-suppressions-limit-not-whole, check-suppressions-limit-below-one
// GROUP: check-suppressions-no-files, check-suppressions-unknown-argument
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

// GROUP: check-suppressions-first-line-only, check-suppressions-line-number
test('reads each line of a block comment and names its line number', () => {
  const block = (line) => `export const a = 1\n/* text\r\n * ${line}\r\n */\nexport const b = 2\n`
  const counted = { 'src/alpha.ts': block(`biome-ignore ${ANY}: reason`) }
  passesWithTotal(check(counted, { [ANY]: 1 }), 1)
  const refused = { 'src/alpha.ts': block('eslint-disable') }
  assert.match(output(blocks(check(refused, {}))), /src\/alpha\.ts:3\b/)
})

test('reads a type check directive after three slashes', () => {
  const counted = { 'src/alpha.ts': `/// ${TS}: reason\nexport const a: string = 1\n` }
  passesWithTotal(check(counted, { [TS]: 1 }), 1)
  const refused = { 'src/alpha.ts': '/// @ts-nocheck\nexport const a = 1\n' }
  names(blocks(check(refused, {})), '@ts-nocheck')
})

// GROUP: check-suppressions-rule-value
test('counts a rule with a value in brackets as the rule, also when the value has a colon', () => {
  const tracked = {
    'src/alpha.ts': `// biome-ignore ${ANY}(a:b) ${NON_NULL}(c): reason\nexport const a = 1\n`,
  }
  passesWithTotal(check(tracked, { [ANY]: 1, [NON_NULL]: 1 }), 2)
})

// GROUP: check-suppressions-same-line-lost, check-suppressions-next-line-lost
// GROUP: check-suppressions-comment-order
test('reads comments behind code, inside a template expression and at the end of a file', () => {
  const comment = `/* biome-ignore ${ANY}: reason */`
  const tracked = {
    'src/alpha.ts': `const a = 1 ${comment}\nexport const b = \`\${a ${comment}}\`\n${comment}\n`,
  }
  passesWithTotal(check(tracked, { [ANY]: 3 }), 3)

  const range = (word) => `// biome-ignore-${word} ${ANY}: reason\n`
  const inOrder = { 'src/alpha.ts': `export const a = 1 ${range('start')}${range('end')}` }
  passesWithTotal(check(inOrder, { [`-start ${ANY}`]: 1 }), 1)
})

// GROUP: check-suppressions-end-of-any-rule
test('refuses a range that no later end of the same rule closes', () => {
  const start = `// biome-ignore-start ${ANY}: reason\n`
  const end = (rule) => `// biome-ignore-end ${rule}: reason\n`
  const code = 'export const a = 1\n'
  for (const text of [end(ANY) + start + code, start + code + end(NON_NULL)]) {
    const r = blocks(check({ 'src/alpha.ts': text }, { [`-start ${ANY}`]: 1 }))
    names(r, 'src/alpha.ts')
  }
})

// GROUP: check-suppressions-css-escape, check-suppressions-css-single-quotes
test('does not count a directive in a CSS string that holds an escaped quote', () => {
  const fake = `biome-ignore ${NON_NULL}: reason`
  const tracked = {
    'src/escape.css': `a::after { content: "\\" /* ${fake} */"; }\n`,
    'src/single.css': `a::after { content: '\\' /* ${fake} */'; }\n`,
    'src/real.ts': ignore(),
  }
  passesWithTotal(check(tracked, { [ANY]: 1 }), 1)
})

// GROUP: check-suppressions-update-with-finding
test('writes nothing on update when a file holds a refused directive', () => {
  const tracked = { 'src/alpha.ts': `/* eslint-disable */\n${ignore()}` }
  withRepo({ tracked, limits: { [ANY]: 2 } }, (repo) => {
    const before = repo.raw()
    names(blocks(run(repo.dir, '--update')), 'eslint-disable')
    assert.equal(repo.raw(), before)
  })
})

// GROUP: check-suppressions-current-folder
test('reads the whole repository when it starts in a subfolder', () => {
  const tracked = { 'src/alpha.ts': ignore(), 'other/beta.ts': ignore() }
  withRepo({ tracked, limits: { [ANY]: 2 } }, ({ dir }) =>
    passesWithTotal(run(join(dir, 'src')), 2),
  )
})

// GROUP: check-suppressions-space-needed
test('counts a Biome directive without a space before the rule', () => {
  const script = {
    'src/alpha.ts': `// biome-ignore${ANY}: reason\nexport const a = 1\n// biome-ignore-all${ANY}: reason\n`,
  }
  passesWithTotal(check(script, { [ANY]: 1, [`-all ${ANY}`]: 1 }), 2)
  const css = { 'src/alpha.css': `/* biome-ignore${ANY}: reason */\na { color: red; }\n` }
  passesWithTotal(check(css, { [ANY]: 1 }), 1)
})

// GROUP: check-suppressions-check-refused
test('refuses the directive that switches type checks off in any letter case', () => {
  const tracked = { 'src/alpha.ts': '// @ts-NoCheck\nexport const a = 1\n' }
  assert.match(output(blocks(check(tracked, {}))), /src\/alpha\.ts:1 @ts-nocheck/)
  const checked = { 'src/alpha.js': `// @ts-check\n${ignore()}` }
  passesWithTotal(check(checked, { [ANY]: 1 }), 1)
})

test('counts an expected type error after slashes inside a block comment', () => {
  const tracked = { 'src/alpha.ts': `/*// ${TS} */\nexport const a: string = 1\n` }
  passesWithTotal(check(tracked, { [TS]: 1 }), 1)
})

// GROUP: check-suppressions-ts-ignore-allowed, check-suppressions-type-check-line
test('refuses an ignored type error after code, on its own line and in screen code', () => {
  const cases = {
    'src/after.ts': 'export const a = 1 // @ts-ignore\nexport const b: string = 1\n',
    'src/line.ts': 'export const a = 1\n// @ts-ignore\nexport const b: string = 1\n',
    'src/screen.tsx': 'export const A = () => <p>{/* @ts-ignore */}</p>\n',
  }
  const lines = { 'src/after.ts': 1, 'src/line.ts': 2, 'src/screen.tsx': 1 }
  for (const [file, text] of Object.entries(cases))
    names(blocks(check({ [file]: text }, {})), `${file}:${lines[file]} @ts-ignore`)
})

// GROUP: check-suppressions-type-check-twice
test('counts an expected type error once when the parser reads its place more than once', () => {
  const tracked = {
    'src/alpha.ts': `export const f = (\n  // ${TS}: reason\n  a: string = 1,\n) => a\n`,
  }
  passesWithTotal(check(tracked, { [TS]: 1 }), 1)
})

test('passes on this repository', () => {
  passes(run(ROOT))
})
