// Run: node --test .claude/pipeline.repo.test.mjs
//
// Spawns pipeline.test.mjs against a throwaway git worktree of HEAD. A synthetic fixture root
// cannot satisfy pipeline.test.mjs's `git ls-files`, `.claude/agents/*.md`, and model-literal-site
// checks without reproducing most of the repo, so this suite mutates a REAL COPY of HEAD instead.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { assertSingleOccurrence } from './hooks/run-mutations.mjs'
import { runNode } from './hooks/spawn.testkit.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SCRIPT = join(HERE, 'pipeline.test.mjs')

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' })
}

/** A throwaway worktree of HEAD, removed however the body exits (git worktree remove --force). */
function withWorktree(fn) {
  const base = mkdtempSync(join(tmpdir(), 'pipeline-repo-'))
  const wt = join(base, 'wt')
  git(['worktree', 'add', '--detach', wt, 'HEAD'], HERE)
  try {
    return fn({ wt })
  } finally {
    try {
      git(['worktree', 'remove', '--force', wt], HERE)
    } catch {
      /* best effort; the temp dir removal below still cleans up the files */
    }
    rmSync(base, { recursive: true, force: true })
  }
}

function run(wt) {
  return runNode('pipeline', [SCRIPT, wt])
}

// CONTROL: green
// GROUP: pipeline-always-blocks
test('a pristine worktree of HEAD passes', () =>
  withWorktree(({ wt }) => {
    const { status } = run(wt)
    assert.equal(status, 0)
  }))

// CONTROL: red
// GROUP: pipeline-always-passes
test('renaming a lefthook pre-commit command the spec still declares blocks', () =>
  withWorktree(({ wt }) => {
    const path = join(wt, 'lefthook.yml')
    const text = readFileSync(path, 'utf8')
    const anchor = '    soft-delete-guard:\n'
    assertSingleOccurrence(text, anchor, 'pipeline-repo-rename-lefthook-command')
    writeFileSync(path, text.replace(anchor, '    soft-delete-guard-renamed:\n'))
    const { status, stderr } = run(wt)
    assert.equal(status, 1)
    assert.match(stderr, /soft-delete-guard/)
  }))

// GROUP: pipeline-memory-key-allowed
test("a memory key in an agent's frontmatter blocks", () =>
  withWorktree(({ wt }) => {
    const path = join(wt, '.claude/agents/semantic-reviewer.md')
    const text = readFileSync(path, 'utf8')
    const anchor = 'tools: Read, Glob, Grep, Bash\n'
    assertSingleOccurrence(text, anchor, 'pipeline-repo-agent-memory-key')
    writeFileSync(path, text.replace(anchor, `${anchor}memory: project\n`))
    const { status, stderr } = run(wt)
    assert.equal(status, 1)
    assert.match(stderr, /memory/)
  }))

// GROUP: pipeline-agent-memory-tracked-allowed
test('a tracked file under .claude/agent-memory blocks', () =>
  withWorktree(({ wt }) => {
    const dir = join(wt, '.claude/agent-memory/scratch')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'MEMORY.md')
    writeFileSync(file, '# scratch\n')
    git(['add', '-f', file], wt)
    const { status, stderr } = run(wt)
    assert.equal(status, 1)
    assert.match(stderr, /agent-memory\/scratch\/MEMORY\.md/)
  }))

// GROUP: pipeline-apps-web-claude-tracked-allowed
test('a tracked file under apps/web/.claude blocks', () =>
  withWorktree(({ wt }) => {
    const dir = join(wt, 'apps/web/.claude')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'settings.json')
    writeFileSync(file, '{}\n')
    git(['add', '-f', file], wt)
    const { status, stderr } = run(wt)
    assert.equal(status, 1)
    assert.match(stderr, /apps\/web\/\.claude\/settings\.json/)
  }))

// GROUP: pipeline-skill-boolean-check-disabled
test('a non-boolean skill flag in pipeline.json blocks', () =>
  withWorktree(({ wt }) => {
    const path = join(wt, '.claude/pipeline.json')
    const text = readFileSync(path, 'utf8')
    const anchor = '"skill": true'
    assertSingleOccurrence(text, anchor, 'pipeline-repo-skill-string')
    writeFileSync(path, text.replace(anchor, '"skill": "true"'))
    const { status, stderr } = run(wt)
    assert.equal(status, 1)
    assert.match(stderr, /skill "true" is not a boolean/)
  }))

// GROUP: pipeline-skill-tools-dropped
test('a skill agent whose tools omit Skill blocks', () =>
  withWorktree(({ wt }) => {
    const path = join(wt, '.claude/agents/code-review-skill.md')
    const text = readFileSync(path, 'utf8')
    const anchor = 'tools: Read, Glob, Grep, Bash, Skill\n'
    assertSingleOccurrence(text, anchor, 'pipeline-repo-skill-tool-dropped')
    writeFileSync(path, text.replace(anchor, 'tools: Read, Glob, Grep, Bash\n'))
    const { status, stderr } = run(wt)
    assert.equal(status, 1)
    assert.match(stderr, /code-review-skill: tools/)
  }))

// GROUP: pipeline-coderabbit-include-always-passes
test('a security path glob matching no tracked file blocks', () =>
  withWorktree(({ wt }) => {
    const path = join(wt, '.claude/pipeline.json')
    const text = readFileSync(path, 'utf8')
    const anchor = '"apps/web/app/**/route.ts"'
    assertSingleOccurrence(text, anchor, 'pipeline-repo-glob-matches-nothing')
    writeFileSync(path, text.replace(anchor, '"apps/web/app/**/no-such-file.ts"'))
    const { status, stderr } = run(wt)
    assert.equal(status, 1)
    assert.match(stderr, /no-such-file\.ts/)
  }))

// GROUP: pipeline-ls-files-error-swallowed
// GROUP: pipeline-ls-files-error-counts-as-match
test('a declared glob git ls-files rejects blocks', () =>
  withWorktree(({ wt }) => {
    const path = join(wt, '.claude/pipeline.json')
    const text = readFileSync(path, 'utf8')
    const anchor = '"apps/web/app/**/route.ts"'
    assertSingleOccurrence(text, anchor, 'pipeline-repo-glob-outside-repo')
    writeFileSync(path, text.replace(anchor, '"../outside/**/route.ts"'))
    const { status, stdout, stderr } = run(wt)
    assert.equal(status, 1)
    assert.match(stderr, /git ls-files failed/)
    assert.doesNotMatch(stdout, /coderabbit include matches a tracked file: \.\.\/outside/)
  }))

// GROUP: pipeline-coderabbit-include-always-passes
test('a !-exclude hiding a security path blocks', () =>
  withWorktree(({ wt }) => {
    editCr(wt, (lines) => {
      const [s] = filtersRange(lines)
      lines.splice(s + 1, 0, '    - "!apps/web/app/auth/**"')
      return lines
    })
    const { status, stderr } = run(wt)
    assert.equal(status, 1)
    assert.match(stderr, /!apps\/web\/app\/auth\/\*\*/)
  }))

// GROUP: pipeline-coderabbit-include-always-passes
test('a !-exclude hiding a package.json include blocks', () =>
  withWorktree(({ wt }) => {
    editCr(wt, (lines) => {
      const [s] = filtersRange(lines)
      lines.splice(s + 1, 0, '    - "!package.json"')
      return lines
    })
    const { status, stderr } = run(wt)
    assert.equal(status, 1)
    assert.match(stderr, /!package\.json/)
  }))

// GROUP: pipeline-supabase-cli-ignores-mismatch
test('a workflow supabase/setup-cli version differing from supabaseCli blocks', () =>
  withWorktree(({ wt }) => {
    const path = join(wt, '.github/workflows/db-deploy.yml')
    const text = readFileSync(path, 'utf8')
    const anchor = '          version: 2.78.1\n'
    assertSingleOccurrence(text, anchor, 'pipeline-repo-setup-cli-version-mismatch')
    writeFileSync(path, text.replace(anchor, '          version: 2.79.0\n'))
    const { status, stderr } = run(wt)
    assert.equal(status, 1)
    assert.match(stderr, /supabase\/setup-cli versions != 2\.78\.1/)
  }))

// GROUP: pipeline-supabase-cli-pin-in-comment
test('a package.json supabase script pinning the CLI only in a comment blocks', () =>
  withWorktree(({ wt }) => {
    const path = join(wt, 'package.json')
    const text = readFileSync(path, 'utf8')
    const anchor = '"supabase": "pnpm dlx supabase@2.78.1"'
    assertSingleOccurrence(text, anchor, 'pipeline-repo-supabase-pin-in-comment')
    writeFileSync(
      path,
      text.replace(anchor, '"supabase": "pnpm dlx supabase@latest # supabase@2.78.1"'),
    )
    const { status, stderr } = run(wt)
    assert.equal(status, 1)
    assert.match(stderr, /scripts\.supabase .* must contain supabase@2\.78\.1/)
  }))

// GROUP: pipeline-supabase-cli-format-unchecked
test('a non x.y.z supabaseCli in pipeline.json blocks', () =>
  withWorktree(({ wt }) => {
    const path = join(wt, '.claude/pipeline.json')
    const text = readFileSync(path, 'utf8')
    const anchor = '"supabaseCli": "2.78.1"'
    assertSingleOccurrence(text, anchor, 'pipeline-repo-supabase-cli-format')
    writeFileSync(path, text.replace(anchor, '"supabaseCli": "2.78"'))
    const { status, stderr } = run(wt)
    assert.equal(status, 1)
    assert.match(stderr, /supabaseCli must be an exact x\.y\.z version/)
  }))

// --- CodeRabbit path_filters include checks (#2047) ---
// Mutations edit .coderabbit.yaml in the worktree; a no-op edit (include absent) leaves exit 0 and fails the assertion.

const CR_PATH = '.coderabbit.yaml'
const unq = (l) =>
  l
    .trim()
    .replace(/^-\s*/, '')
    .replace(/^(["'])(.*)\1$/, '$2')

/** Lines of the reviews.path_filters block: [start, end) indexes into `lines`. */
function filtersRange(lines) {
  const start = lines.findIndex((l) => /^\s*path_filters:\s*$/.test(l))
  assert.notEqual(start, -1, 'path_filters block missing')
  const indent = lines[start].match(/^\s*/)[0].length
  let end = start + 1
  while (
    end < lines.length &&
    (lines[end].trim() === '' || lines[end].match(/^\s*/)[0].length > indent)
  )
    end++
  return [start, end]
}

function editCr(wt, fn) {
  const path = join(wt, CR_PATH)
  const lines = readFileSync(path, 'utf8').split('\n')
  writeFileSync(path, fn(lines).join('\n'))
}

const ROUTE = 'apps/web/app/**/route.ts'

// GROUP: pipeline-coderabbit-include-always-passes
test('a securityPaths entry missing from the coderabbit path_filters includes blocks', () =>
  withWorktree(({ wt }) => {
    editCr(wt, (lines) => {
      const [s, e] = filtersRange(lines)
      return lines.filter((l, i) => !(i > s && i < e && unq(l) === ROUTE))
    })
    const { status, stderr } = run(wt)
    assert.equal(status, 1)
    assert.match(stderr, /apps\/web\/app\/\*\*\/route\.ts/)
  }))

// GROUP: pipeline-coderabbit-include-always-passes
test('a security path present only under path_instructions blocks', () =>
  withWorktree(({ wt }) => {
    editCr(wt, (lines) => {
      const [s, e] = filtersRange(lines)
      const kept = lines.filter((l, i) => !(i > s && i < e && unq(l) === ROUTE))
      if (!kept.some((l) => /^\s*-\s*path:/.test(l) && l.includes(ROUTE)))
        kept.push('  path_instructions:', `    - path: "${ROUTE}"`, '      instructions: x')
      return kept
    })
    const { status, stderr } = run(wt)
    assert.equal(status, 1)
    assert.match(stderr, /apps\/web\/app\/\*\*\/route\.ts/)
  }))

// GROUP: pipeline-coderabbit-include-always-passes
test('a path_filters include matching no tracked file blocks', () =>
  withWorktree(({ wt }) => {
    editCr(wt, (lines) => {
      const [s] = filtersRange(lines)
      lines.splice(s + 1, 0, '    - "apps/web/no-such-dir-2047/**"')
      return lines
    })
    const { status, stderr } = run(wt)
    assert.equal(status, 1)
    assert.match(stderr, /no-such-dir-2047/)
  }))

// GROUP: pipeline-coderabbit-include-always-passes
test('a !-prefixed path_filters line does not count as an include', () =>
  withWorktree(({ wt }) => {
    editCr(wt, (lines) => {
      const [s, e] = filtersRange(lines)
      const i = lines.findIndex((l, k) => k > s && k < e && unq(l) === ROUTE)
      if (i === -1) lines.splice(s + 1, 0, `    - "!${ROUTE}"`)
      else lines[i] = lines[i].replace(ROUTE, `!${ROUTE}`)
      return lines
    })
    const { status, stderr } = run(wt)
    assert.equal(status, 1)
    assert.match(stderr, /apps\/web\/app\/\*\*\/route\.ts/)
  }))
