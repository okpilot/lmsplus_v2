// Shared fixtures for the check-definer-list suites.

import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runNode } from './spawn.testkit.mjs'

export const GUARD = join(dirname(fileURLToPath(import.meta.url)), 'check-definer-list.mjs')
export const MP = '--base-merge-parent'
export const LIST = 'packages/db/src/__integration__/definer-in-public.known.ts'

/** A list file with one quoted name on each line. It ends with `as const`; the real file does not, and the guard reads both. */
export function listFile(names) {
  const body = names.map((n) => `  '${n}',\n`).join('')
  return `export const KNOWN_PUBLIC_DEFINER_FUNCTIONS = [\n${body}] as const\n`
}

/** Run the guard in the fixture repo, from `cwd` (default: the repo root). */
export function runGuard(r, args, cwd = r.dir) {
  return runNode('check-definer-list', [GUARD, ...args], { cwd, env: r.env })
}
