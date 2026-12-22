// Run: node --test .claude/hooks/check-rule-duplicates.test.mjs
//
// Spawned behaviour of the rule-duplicate guard in throwaway git repos. The real-repo run and the
// pointer-line checks live in check-rule-duplicates.repo.test.mjs.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runNode } from './spawn.testkit.mjs'

const GUARD = join(dirname(fileURLToPath(import.meta.url)), 'check-rule-duplicates.mjs')

const SENTENCE = 'The quick brown fox jumps over the lazy dog every single day.'
const NINE_WORDS = 'The quick brown fox jumps over the lazy dog.'

/** A throwaway git repo, removed however the body exits. */
function withRepo(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'rule-dups-'))
  try {
    const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
    git('init', '-q', '.')
    git('config', 'user.email', 't@example.com')
    git('config', 'user.name', 'Test')
    git('config', 'commit.gpgsign', 'false')
    git('config', 'core.hooksPath', join(dir, '.git', 'no-hooks'))
    const write = (rel, body) => {
      mkdirSync(join(dir, dirname(rel)), { recursive: true })
      writeFileSync(join(dir, rel), body)
    }
    return fn({ dir, git, write })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function run({ dir }, args = []) {
  const { status, stderr, stdout } = runNode('check-rule-duplicates', [GUARD, ...args], {
    cwd: dir,
  })
  return { status, out: `${stderr}\n${stdout}` }
}

// AC1
// CONTROL: red
// GROUP: check-rule-duplicates-always-passes
test('fails when a 10+ word sentence is in two files, naming the sentence and both file:line', () =>
  withRepo((r) => {
    r.write('CLAUDE.md', `# Title\n\n${SENTENCE}\n`)
    r.write('.claude/rules/a.md', `# Other\n\nIntro line.\n\n${SENTENCE}\n`)
    r.git('add', '-A')
    const res = run(r)
    assert.equal(res.status, 1)
    assert.match(res.out, /quick brown fox jumps over the lazy dog every single day/i)
    assert.match(res.out, /CLAUDE\.md:3/)
    assert.match(res.out, /\.claude\/rules\/a\.md:5/)
  }))

// AC2
// CONTROL: green
// GROUP: check-rule-duplicates-always-blocks
test('passes when the same sentence appears twice in one file only', () =>
  withRepo((r) => {
    r.write('CLAUDE.md', `${SENTENCE}\n\nMiddle paragraph.\n\n${SENTENCE}\n`)
    r.write('.claude/rules/a.md', 'A different file with unrelated content.\n')
    r.git('add', '-A')
    assert.equal(run(r).status, 0)
  }))

// AC3
// GROUP: check-rule-duplicates-always-blocks
test('passes when a 9-word sentence is in two files', () =>
  withRepo((r) => {
    r.write('CLAUDE.md', `${NINE_WORDS}\n`)
    r.write('.claude/rules/a.md', `${NINE_WORDS}\n`)
    r.git('add', '-A')
    assert.equal(run(r).status, 0)
  }))

// AC4
// GROUP: check-rule-duplicates-always-blocks
test('passes when the duplicate sits inside fenced code in both files', () =>
  withRepo((r) => {
    r.write('CLAUDE.md', `Intro.\n\n\`\`\`\n${SENTENCE}\n\`\`\`\n`)
    r.write('.claude/rules/a.md', `Intro two.\n\n\`\`\`sh\n${SENTENCE}\n\`\`\`\n`)
    r.git('add', '-A')
    assert.equal(run(r).status, 0)
  }))

// AC5
// GROUP: check-rule-duplicates-always-passes
test('fails when Markdown marks and letter case differ between the two copies', () =>
  withRepo((r) => {
    r.write('CLAUDE.md', '- **NEVER** do the quick brown fox jump over lazy dogs.\n')
    r.write('.claude/rules/a.md', 'never do the quick brown fox jump over lazy dogs.\n')
    r.git('add', '-A')
    const res = run(r)
    assert.equal(res.status, 1)
    assert.match(res.out, /quick brown fox jump over lazy dogs/i)
  }))

// AC6
// GROUP: check-rule-duplicates-always-blocks
test('ignores an untracked file and a file under .claude/worktrees', () =>
  withRepo((r) => {
    r.write('CLAUDE.md', `${SENTENCE}\n`)
    r.git('add', '-A')
    r.write('.claude/rules/untracked.md', `${SENTENCE}\n`)
    r.write('.claude/worktrees/w1/CLAUDE.md', `${SENTENCE}\n`)
    assert.equal(run(r).status, 0)
  }))

// AC7
// GROUP: unknown-flag-accepted
test('exits 2 on an unknown flag', () =>
  withRepo((r) => {
    r.write('CLAUDE.md', 'Plain content.\n')
    r.git('add', '-A')
    const res = run(r, ['--no-such-flag'])
    assert.equal(res.status, 2)
    assert.match(res.out, /no-such-flag/)
  }))

// AC7
// GROUP: blocking-exit-not-2
test('exits 2 when git cannot list files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rule-dups-nogit-'))
  try {
    const { status } = runNode('check-rule-duplicates', [GUARD], {
      cwd: dir,
      env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() },
    })
    assert.equal(status, 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// AC11
// GROUP: check-rule-duplicates-always-passes
test('fails when a 10+ word sentence hard-wrapped differently in two files is copied', () =>
  withRepo((r) => {
    r.write('CLAUDE.md', 'The quick brown fox jumps over\nthe lazy dog every single day.\n')
    r.write(
      '.claude/rules/a.md',
      'The quick brown fox\njumps over the lazy dog\nevery single day.\n',
    )
    r.git('add', '-A')
    const res = run(r)
    assert.equal(res.status, 1)
    assert.match(res.out, /quick brown fox jumps over the lazy dog every single day/i)
  }))

const S = 'The quick brown fox jumps over the lazy dog every single day.'

/** Two tracked files, staged, run with no argument. */
function twoFiles(a, b) {
  return withRepo((r) => {
    r.write('CLAUDE.md', a)
    r.write('.claude/rules/a.md', b)
    r.git('add', '-A')
    return run(r)
  })
}

// AC12
// GROUP: check-rule-duplicates-always-passes
test('fails when a sentence directly under a heading is copied plain into another file', () => {
  assert.equal(twoFiles(`# Title\n${S}\n`, `${S}\n`).status, 1)
})

// AC13
// GROUP: check-rule-duplicates-always-passes
test('fails when the sentence wrapped over > quote lines is copied on one line', () => {
  const a = '> The quick brown fox jumps over\n> the lazy dog every single day.\n'
  assert.equal(twoFiles(a, `${S}\n`).status, 1)
})

// AC14
// GROUP: check-rule-duplicates-always-passes
test('fails when a wrapped line starting with **word** continues the sentence', () => {
  const a = 'The quick brown fox jumps\n**over** the lazy dog every single day.\n'
  assert.equal(twoFiles(a, `${S}\n`).status, 1)
})

// AC14
// GROUP: check-rule-duplicates-always-passes
test('fails when a wrapped line starting with #2239 continues the sentence', () => {
  const a = 'The quick brown fox jumps over\n#2239 the lazy dog every single day.\n'
  const b = 'The quick brown fox jumps over 2239 the lazy dog every single day.\n'
  assert.equal(twoFiles(a, b).status, 1)
})

// AC15
// GROUP: check-rule-duplicates-always-passes
test('fails when a bold sentence with its closing marks before the space is copied plain', () => {
  assert.equal(twoFiles(`**${S}** Next.\n`, `${S}\n`).status, 1)
})

// AC16
// GROUP: check-rule-duplicates-always-passes
test('pre-commit form reads the staged content: a staged copy fails after the working tree changes', () =>
  withRepo((r) => {
    r.write('CLAUDE.md', `${S}\n`)
    r.write('.claude/rules/a.md', `${S}\n`)
    r.git('add', '-A')
    r.write('.claude/rules/a.md', 'Changed in the working tree only.\n')
    assert.equal(run(r).status, 1)
    assert.equal(run(r, ['--all']).status, 0)
  }))

// AC16
// GROUP: check-rule-duplicates-always-blocks
test('pre-commit form passes when the copy is only unstaged', () =>
  withRepo((r) => {
    r.write('CLAUDE.md', `${S}\n`)
    r.write('.claude/rules/a.md', 'Unrelated staged content.\n')
    r.git('add', '-A')
    r.write('.claude/rules/a.md', `${S}\n`)
    assert.equal(run(r).status, 0)
  }))

// AC18
// GROUP: check-rule-duplicates-always-blocks
test('passes when only identical front-matter model and tools lines repeat across files', () => {
  const fm = (d) =>
    `---\ndescription: ${d}\nmodel: sonnet\ntools: Read, Glob, Grep, Bash, Write, Edit\n---\n`
  const res = twoFiles(
    `${fm('Writes tests before any code exists.')}Alpha body text.\n`,
    `${fm('Reviews every pushed change for defects.')}Beta body text.\n`,
  )
  assert.equal(res.status, 0, res.out)
})

// AC21
// GROUP: check-rule-duplicates-always-blocks, unknown-flag-accepted
test('exits 2 on a repeated --all and on an unknown flag', () =>
  withRepo((r) => {
    r.write('CLAUDE.md', 'Plain content.\n')
    r.git('add', '-A')
    assert.equal(run(r, ['--all']).status, 0)
    assert.equal(run(r, ['--all', '--all']).status, 2)
    assert.equal(run(r, ['--x']).status, 2)
  }))

// AC21
// GROUP: missing-file-not-skipped, check-rule-duplicates-always-blocks
test('--all skips a tracked file that is missing from the working tree', () =>
  withRepo((r) => {
    r.write('CLAUDE.md', 'Plain content.\n')
    r.write('.claude/gone.md', 'Present when committed.\n')
    r.git('add', '-A')
    r.git('commit', '-q', '-m', 'x')
    rmSync(join(r.dir, '.claude/gone.md'))
    assert.equal(run(r, ['--all']).status, 0)
  }))

// AC21
// GROUP: staged-content-not-read, blocking-exit-not-2
test('pre-commit form exits 2 when a staged entry has no blob', () =>
  withRepo((r) => {
    r.write('CLAUDE.md', 'Plain content.\n')
    r.write('.claude/x.md', 'Present in the working tree.\n')
    r.git('add', '-A')
    r.git(
      'update-index',
      '--add',
      '--cacheinfo',
      '100644,1111111111111111111111111111111111111111,.claude/x.md',
    )
    assert.equal(run(r).status, 2)
  }))
