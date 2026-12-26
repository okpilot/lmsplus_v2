// A module of its own: harness.ts imports @repo/db/test-helpers, which needs the service-role env
// when it loads. harness.ts exports this function too.
import { randomUUID } from 'node:crypto'
/**
 * A name suffix for the fixtures of one test file. Test files run in parallel processes on ONE
 * database, so a suffix from the clock alone can be the same in two files. Nothing would report it:
 * `seedReferenceData` upserts on `code`, both files get the SAME subject, and the `afterAll` of one
 * deletes it under the other. The time makes leftover rows readable; the 8 random hex digits make
 * it unique enough.
 */
export function fixtureSuffix(): string {
  return `${Date.now()}-${randomUUID().slice(0, 8)}`
}
