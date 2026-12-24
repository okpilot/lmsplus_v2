// Loads typescript for the guards that parse code.
import { execFileSync } from 'node:child_process'
import { createRequire, enableCompileCache } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The typescript module. A linked worktree has no node_modules: fall back to the main checkout's.
 * Exits 2 with a message that starts with `label` when neither has it.
 * `require`, not `import()`: Node parses the whole file to find the format of an import.
 */
export function loadTypescript(label) {
  enableCompileCache()
  try {
    return createRequire(import.meta.url)('typescript')
  } catch (first) {
    try {
      const here = dirname(fileURLToPath(import.meta.url))
      const common = execFileSync(
        'git',
        ['rev-parse', '--path-format=absolute', '--git-common-dir'],
        { cwd: here, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      ).trim()
      return createRequire(join(dirname(common), 'package.json'))('typescript')
    } catch {
      const [reason] = first.message.split('\n')
      console.error(`✖ ${label}: cannot load 'typescript' (${reason}). Run pnpm install.`)
      process.exit(2)
    }
  }
}
