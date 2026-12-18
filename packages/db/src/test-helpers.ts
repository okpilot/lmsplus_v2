// Public test-helper surface for the app-layer integration tier (#925).
//
// Re-exports the service-role seed/cleanup utilities that both the packages/db
// integration tests and the apps/web app-layer integration tier share. These
// modules import ONLY `@supabase/supabase-js` (never `vitest`), so this entry
// point is import-safe — it pulls no test framework into any runtime graph.
//
// This is NOT a barrel over feature code (code-style.md §4) — it is a single,
// intentional test-only aggregation point, mirroring how `@repo/db/server`
// exposes one concern per export path.

// biome-ignore lint/performance/noBarrelFile: test-only aggregation point (#925)
export { cleanupReferenceData, cleanupTestData, type ReferenceIds } from './__integration__/cleanup'
export { P, saveAndFinish } from './__integration__/save-and-finish'
export { seedQuestions, seedReferenceData } from './__integration__/seed'
export {
  createTestOrg,
  createTestUser,
  getAdminClient,
  getAnonClient,
  getAuthenticatedClient,
} from './__integration__/setup'
export {
  createPart3Org,
  forceEndSession,
  type Part3Org,
  startPart3Exam,
} from './__integration__/vfr-rt-part3-org'
export { enrolStudent, GRANDFATHER_COURSE_IDS } from './enrol-students'
