/**
 * Argv parsing for scripts/import-questions.ts. It is a separate file because an import of that
 * script runs the importer.
 *
 * A value may start with a dash, because a path may.
 */
export type ImportArgs = { file: string; baseDir: string }

export function parseImportArgs(argv: readonly string[]): ImportArgs {
  let file = ''
  let baseDir = ''
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]
    const value = argv[i + 1]
    if (flag !== '--file' && flag !== '--base-dir') throw new Error(`Unknown argument: ${flag}`)
    if (!value) throw new Error(`Missing value for ${flag}`)
    if (flag === '--file') file = value
    else baseDir = value
  }
  return { file, baseDir }
}
