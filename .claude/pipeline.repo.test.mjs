// Run: node --test .claude/pipeline.repo.test.mjs
//
// Spawns pipeline.test.mjs against a throwaway git clone of HEAD. A synthetic fixture root
// cannot satisfy pipeline.test.mjs's `git ls-files`, `.claude/agents/*.md`, and model-literal-site
// checks without reproducing most of the repo, so this suite mutates a REAL COPY of HEAD instead.

import './hooks/git-env.testkit.mjs'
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

/** A throwaway shared clone of HEAD, removed however the body exits. */
function withWorktree(fn) {
  const base = mkdtempSync(join(tmpdir(), 'pipeline-repo-'))
  const wt = join(base, 'wt')
  try {
    const sha = git(['rev-parse', 'HEAD'], HERE).trim()
    const top = git(['rev-parse', '--show-toplevel'], HERE).trim()
    git(['clone', '--quiet', '--no-checkout', '--shared', top, wt], HERE)
    git(['checkout', '--quiet', '--detach', sha], wt)
    return fn({ wt })
  } finally {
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
    const path = join(wt, '.claude/agents/doc-updater.md')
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

// GROUP: pipeline-glob-check-always-passes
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

// GROUP: pipeline-unlisted-server-action-allowed
// GROUP: pipeline-always-passes
test('a server action file outside the security paths blocks and is named', () =>
  withWorktree(({ wt }) => {
    const dir = join(wt, 'apps/web/lib/unlisted')
    mkdirSync(dir, { recursive: true })
    const action = join(dir, 'save-note.ts')
    writeFileSync(action, '// Saves a note.\n"use server"\n\nexport async function saveNote() {}\n')
    // A test file is excluded, so it must not be named.
    const excluded = join(dir, 'save-note.test.ts')
    writeFileSync(excluded, "'use server'\n")
    git(['add', '-f', action, excluded], wt)
    const { status, stderr } = run(wt)
    assert.equal(status, 1)
    assert.match(stderr, /apps\/web\/lib\/unlisted\/save-note\.ts/)
    assert.doesNotMatch(stderr, /save-note\.test\.ts/)
  }))

// GROUP: pipeline-server-action-check-error-passes
// GROUP: pipeline-always-passes
test('a server action check that cannot read a tracked file blocks', () =>
  withWorktree(({ wt }) => {
    // Tracked, outside securityPaths, and gone from disk: only the server action check reads it.
    rmSync(join(wt, 'apps/web/lib/stale-deployment.ts'))
    const { status, stderr } = run(wt)
    assert.equal(status, 1)
    assert.match(stderr, /server action check could not run/)
  }))

// GROUP: pipeline-empty-security-paths-allowed
// GROUP: pipeline-always-passes
test('an empty securityPaths list or entry blocks', () =>
  withWorktree(({ wt }) => {
    const path = join(wt, '.claude/pipeline.json')
    const spec = JSON.parse(readFileSync(path, 'utf8'))
    // Each value makes git ls-files list every file.
    for (const securityPaths of [[], ['']]) {
      writeFileSync(path, JSON.stringify({ ...spec, securityPaths }))
      const { status, stderr } = run(wt)
      assert.equal(status, 1, JSON.stringify(securityPaths))
      assert.match(stderr, /securityPaths is empty or holds an empty entry/)
    }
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
    assert.doesNotMatch(stdout, /declared path exists: \.\.\/outside/)
  }))

// GROUP: pipeline-supabase-cli-ignores-mismatch
test('a workflow supabase/setup-cli version differing from supabaseCli blocks', () =>
  withWorktree(({ wt }) => {
    const path = join(wt, '.github/workflows/release.yml')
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
