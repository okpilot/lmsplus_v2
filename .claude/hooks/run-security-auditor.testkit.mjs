// Shared fixtures for run-security-auditor.sh's spawned graded-control suites
// (importers: `git grep -l run-security-auditor.testkit -- .claude/hooks`).
//
// Not a guard and not a suite: it defines no tests, so it needs no `ci.yml` step of its own —
// each importing suite has one. Importing a `.test.mjs` file re-registers and re-runs its tests;
// this file exists so neither suite has to import the other to reach these helpers.

import { spawnSync } from 'node:child_process'
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertUsable } from './spawn.testkit.mjs'

// import.meta.url resolves inside whichever tree runs the suite — the real repo when run
// directly, a throwaway worktree copy when run-mutations.mjs grades a mutation.
export const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'run-security-auditor.sh')

export const TIMEOUT_MS = 60_000

/**
 * Scaffold a throwaway scratch dir + `claude` PATH shim + `.claude/agents` stub shared by every
 * `setup*ShimRepo()` in the importing suites. Returns the directories; the caller adds
 * repo-specific content.
 *
 * @param {string} prefix    `mkdtempSync` prefix, distinguishing scratch dirs across setups
 * @param {string} shimBody  a full shebang script written to the shim's `claude` executable
 */
export function initShimScratch(prefix, shimBody) {
  const scratch = mkdtempSync(join(tmpdir(), prefix))
  const shimDir = join(scratch, 'shim')
  const repoDir = join(scratch, 'repo')
  mkdirSync(shimDir, { recursive: true })
  mkdirSync(join(repoDir, '.claude/agents'), { recursive: true })
  writeFileSync(join(shimDir, 'claude'), shimBody)
  chmodSync(join(shimDir, 'claude'), 0o755)
  writeFileSync(join(repoDir, '.claude/agents/security-auditor.md'), '# stub auditor prompt\n')
  writeFileSync(join(repoDir, 'file.txt'), 'base\n')
  return { scratch, shimDir, repoDir }
}

/** Run `git args` in `cwd`; throws on a kill, a spawn failure or a non-zero exit. */
function runFixtureGit(args, cwd) {
  // LEFTHOOK=0: fixture commits never run an installed lefthook hook.
  const r = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: TIMEOUT_MS,
    env: { ...process.env, LEFTHOOK: '0' },
  })
  assertUsable(`git ${args.join(' ')}`, r, TIMEOUT_MS)
  // assertUsable never reads exit codes.
  if (r.status !== 0) {
    throw new Error(`fixture: git ${args.join(' ')} exited ${r.status}: ${r.stderr}`)
  }
  return r
}

/** A `git` runner bound to `repoDir`, shared by every `setup*ShimRepo()` in the importing suites. */
export function gitFactory(repoDir) {
  return (args) => runFixtureGit(args, repoDir)
}

/** `git init -q --bare` in `remoteDir`, failing loudly. */
export function initBareRemote(remoteDir) {
  return runFixtureGit(['init', '-q', '--bare'], remoteDir)
}

/** `git init` + identity config + a first commit of everything currently on disk. */
export function commitInit(git, message = 'init') {
  git(['init', '-q'])
  git(['config', 'user.email', 'test@test.local'])
  git(['config', 'user.name', 'test'])
  git(['add', '-A'])
  git(['commit', '-qm', message])
}

export const ZERO_SHA = '0'.repeat(40)

/** One git pre-push stdin line: `<local ref> <local sha> <remote ref> <remote sha>`. */
export function pushLine(lref, lsha, rref = lref, rsha = ZERO_SHA) {
  return `${lref} ${lsha} ${rref} ${rsha}\n`
}

/** Pin the default branch to `master`, push it to `origin`, and branch `feature` off it. */
export function masterBase(git) {
  // A suite may copy `lefthook.yml` + the hook into the repo later; keep them out of `add -A`.
  const gitDir = git(['rev-parse', '--absolute-git-dir']).stdout.trim()
  appendFileSync(
    join(gitDir, 'info', 'exclude'),
    'lefthook.yml\n.claude/hooks/run-security-auditor.sh\n',
  )
  git(['branch', '-M', 'master'])
  git(['push', '-q', 'origin', 'master'])
  git(['checkout', '-q', '-b', 'feature'])
}

/**
 * Spawn the real hook with no arguments and git's pre-push stdin on `input` — the way lefthook's
 * pre-push command runs it (`use_stdin: true`). Default `input` = a push line for HEAD, computed
 * before the scratch dir is removed. Removes the scratch dir when done, success or failure.
 *
 * @param {{scratch: string, shimDir: string, repoDir: string}} built  a setup*Repo() result
 * @param {Record<string, string>} [extraEnv]  additional env vars for the hook's own process
 * @param {{input?: string, hook?: string}} [opts]  git's pre-push stdin; a copy of the hook to run
 */
export function runHookAndCleanup(
  { scratch, shimDir, repoDir },
  extraEnv = {},
  { input, hook = HOOK } = {},
) {
  try {
    let stdin = input
    if (stdin === undefined) {
      const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' })
      stdin = head.status === 0 ? pushLine('refs/heads/HEAD', head.stdout.trim()) : ''
    }
    const r = spawnSync('bash', [hook], {
      cwd: repoDir,
      encoding: 'utf8',
      timeout: TIMEOUT_MS,
      input: stdin,
      env: { ...process.env, PATH: `${shimDir}:${process.env.PATH}`, ...extraEnv },
    })
    assertUsable('run-security-auditor.sh', r, TIMEOUT_MS)
    return r
  } finally {
    // A test may read the shim's `prompt.txt` capture after the run: defer removal to exit.
    if (existsSync(join(scratch, 'prompt.txt'))) {
      process.once('exit', () => rmSync(scratch, { recursive: true, force: true }))
    } else {
      rmSync(scratch, { recursive: true, force: true })
    }
  }
}

// Exit 124 is the code `timeout $AUDIT_TIMEOUT_SECS` reports on a kill — this shim never sleeps,
// it just returns that code directly, so tests using it stay fast under `--jobs` load.
export const TIMEOUT_SHIM = `#!/usr/bin/env bash
echo "simulated claude CLI timeout" >&2
exit 124
`

// Exit 137 is what `timeout -k` reports when the CLI ignored SIGTERM and needed SIGKILL.
export const KILL_AFTER_TIMEOUT_SHIM = `#!/usr/bin/env bash
echo "simulated claude CLI killed after the timeout grace period" >&2
exit 137
`
