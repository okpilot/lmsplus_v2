// Gives the app code as syntax trees without types, for tests that read each app file.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const REPO = join(import.meta.dirname, '../../../..')
const SOURCE = /^(apps\/web|packages\/[^/]+\/src)\/.*\.tsx?$/
const NOT_APP_CODE = [
  /\.(test|spec)\.tsx?$/,
  /\.d\.ts$/,
  /^apps\/web\/(e2e|scripts)\//,
  /\/(__integration__|integration-support|test-support)\//,
  /\/test-helpers\.ts$/,
  /\/vitest[^/]*$/,
]

/** True for a `.ts` or `.tsx` file of `apps/web` or `packages/<name>/src` that is no test or script. */
export const isAppCode = (path: string) =>
  SOURCE.test(path) && !NOT_APP_CODE.some((pattern) => pattern.test(path))

export const parseSource = (path: string, text: string) =>
  ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)

/** The app files that git tracks, with their path in the repo. */
export function readAppCode(): Map<string, ts.SourceFile> {
  const tracked = execFileSync('git', ['ls-files', '-z', '--', 'apps/web', 'packages'], {
    cwd: REPO,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  })
  const paths = tracked.split('\0').filter(isAppCode)
  return new Map(
    paths.map((path) => [path, parseSource(path, readFileSync(join(REPO, path), 'utf8'))]),
  )
}
