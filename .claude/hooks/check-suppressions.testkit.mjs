// Fixtures for the check-suppressions suite: a throwaway repo and a CLI runner.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runNode } from './spawn.testkit.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
export const GUARD = join(HERE, 'check-suppressions.mjs')
export const ROOT = join(HERE, '..', '..')
export const LIMITS = '.claude/suppression-limits.json'

export const run = (dir, ...args) => runNode('check-suppressions', [GUARD, ...args], { cwd: dir })

/**
 * A fresh repo with `tracked` files in the index, then `untracked` files, and the limits file.
 * `limits`: an object, a raw string, or null for no file.
 */
export function withRepo({ tracked, untracked = {}, limits }, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'suppressions-'))
  try {
    const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' })
    const write = (rel, body) => {
      mkdirSync(join(dir, dirname(rel)), { recursive: true })
      writeFileSync(join(dir, rel), body)
    }
    git('init', '-q', '.')
    for (const [rel, body] of Object.entries(tracked)) write(rel, body)
    if (limits !== null)
      write(LIMITS, typeof limits === 'string' ? limits : `${JSON.stringify(limits, null, 2)}\n`)
    git('add', '-A')
    for (const [rel, body] of Object.entries(untracked)) write(rel, body)
    const raw = () =>
      existsSync(join(dir, LIMITS)) ? readFileSync(join(dir, LIMITS), 'utf8') : null
    return fn({ dir, write, raw, limits: () => JSON.parse(raw()) })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** One run of the guard over a fresh repo. */
export const check = (tracked, limits, ...args) =>
  withRepo({ tracked, limits }, ({ dir }) => run(dir, ...args))
