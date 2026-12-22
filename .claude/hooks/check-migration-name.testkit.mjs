// Shared fixtures for the check-migration-name suites.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { runNode } from './spawn.testkit.mjs'

export const GUARD = join(dirname(fileURLToPath(import.meta.url)), 'check-migration-name.mjs')
export const GUARD_URL = pathToFileURL(GUARD).href

/** A throwaway folder holding empty files (a name ending in `/` becomes a subfolder), removed however the body exits. */
export function withDir(names, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'migration-name-'))
  try {
    for (const name of names) {
      if (name.endsWith('/')) mkdirSync(join(dir, name), { recursive: true })
      else writeFileSync(join(dir, name), '')
    }
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Run the guard with `args`; `cwd` defaults to the OS temp dir. */
export function runGuard(args, cwd = tmpdir()) {
  return runNode('check-migration-name', [GUARD, ...args], { cwd })
}
