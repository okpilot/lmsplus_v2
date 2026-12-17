/**
 * Question import script — reads JSON files, validates reference data exists,
 * uploads images to Supabase Storage, and inserts questions.
 *
 * Usage:
 *   npx tsx apps/web/scripts/import-questions.ts \
 *     --file "QDB/050-Meteorology/050-01 The atmosphere/050-01-01 - .../file.json" \
 *     --base-dir "QDB/050-Meteorology/050-01 The atmosphere/050-01-01 - .../"
 *
 * Env vars required: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { ImportQuestion } from '@repo/db/import-schema'
import { ImportFileSchema } from '@repo/db/import-schema'
import type { Database, Json } from '@repo/db/types'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { isLocalSupabaseUrl, urlHostForLog } from './content-assertions'
import { findAuthUserIdByEmail } from './find-auth-user'
import { parseImportArgs } from './parse-import-args'

// `ReturnType<typeof createClient>` does not resolve to the type of an actual call —
// `createClient` is generic, and TS instantiates an unresolved return-type query using the
// type parameters' constraints, not their defaults, producing a distinct (and here mismatched)
// SupabaseClient instantiation. Name the concrete type explicitly instead.
type AdminClient = SupabaseClient<Database>

// Load .env.local from apps/web or repo root
function loadEnv() {
  const candidates = [
    resolve(__dirname, '../.env.local'), // apps/web/.env.local
    resolve(__dirname, '../../../.env.local'), // repo root
  ]
  const envPath = candidates.find((p) => existsSync(p))
  if (!envPath) return
  const lines = readFileSync(envPath, 'utf-8').split('\n')
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eqIdx = trimmed.indexOf('=')
    if (eqIdx === -1) continue
    const key = trimmed.slice(0, eqIdx)
    const value = trimmed.slice(eqIdx + 1)
    if (!process.env[key]) process.env[key] = value
  }
}
loadEnv()

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const ORG_NAME = 'Egmont Aviation'
const ORG_SLUG = 'egmont-aviation'
const ADMIN_EMAIL = 'pilot.oleksandr@proton.me'
const BANK_NAME = 'EASA PPL(A) QDB'
const STORAGE_BUCKET = 'question-images'

// ---------------------------------------------------------------------------
// CLI args
// ---------------------------------------------------------------------------

function parseArgs(): { file: string; baseDir: string } {
  // Parsing lives in ./parse-import-args so it can be tested — this file has no exports and calls
  // main() at module scope, so importing it from a test runs the importer rather than the parser.
  const { file, baseDir: parsedBaseDir } = parseImportArgs(process.argv.slice(2))

  if (!file) {
    console.error('Usage: --file <path-to-json> [--base-dir <folder-with-images>]')
    process.exit(1)
  }

  // Images default to sitting beside the JSON that references them.
  const baseDir = parsedBaseDir || dirname(file)

  return { file: resolve(file), baseDir: resolve(baseDir) }
}

// ---------------------------------------------------------------------------
// Supabase admin client
// ---------------------------------------------------------------------------

function createAdminClient(): AdminClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
    process.exit(1)
  }

  const isLocal = isLocalSupabaseUrl(url)
  if (!isLocal && !process.argv.includes('--force-remote')) {
    console.error(
      `Refusing to run against non-local Supabase URL: ${urlHostForLog(url)}\nPass --force-remote to override this safety check.`,
    )
    process.exit(1)
  }
  if (isLocal && process.argv.includes('--force-remote')) {
    console.error(
      `--force-remote was passed but the resolved Supabase URL is LOCAL: ${urlHostForLog(url)}\nThe flag grants permission; it does not change the target. Source apps/web/.env.remote first.`,
    )
    process.exit(1)
  }

  return createClient<Database>(url, key)
}

// ---------------------------------------------------------------------------
// Bootstrap: org, user, question bank
// ---------------------------------------------------------------------------

async function bootstrapOrg(db: AdminClient) {
  const { data, error } = await db
    .from('organizations')
    .upsert({ name: ORG_NAME, slug: ORG_SLUG }, { onConflict: 'slug' })
    .select('id')
    .single()

  if (error) throw new Error(`Failed to upsert org: ${error.message}`)
  console.log(`  Org: ${ORG_NAME} (${data.id})`)
  return data.id as string
}

async function bootstrapUser(db: AdminClient, orgId: string) {
  // Check if auth user exists
  let authUserId = await findAuthUserIdByEmail(db, ADMIN_EMAIL)

  if (!authUserId) {
    const { data: created, error } = await db.auth.admin.createUser({
      email: ADMIN_EMAIL,
      email_confirm: true,
    })
    if (error) throw new Error(`Failed to create auth user: ${error.message}`)
    authUserId = created.user.id
    console.log(`  Auth user created: ${ADMIN_EMAIL}`)
  } else {
    console.log(`  Auth user exists: ${ADMIN_EMAIL}`)
  }

  // Upsert public.users row
  const { error: upsertErr } = await db.from('users').upsert(
    {
      id: authUserId,
      organization_id: orgId,
      email: ADMIN_EMAIL,
      full_name: 'Oleksandr',
      role: 'admin',
    },
    { onConflict: 'id' },
  )
  if (upsertErr) throw new Error(`Failed to upsert user: ${upsertErr.message}`)

  console.log(`  User: ${ADMIN_EMAIL} (${authUserId})`)
  return authUserId
}

async function bootstrapBank(db: AdminClient, orgId: string, userId: string) {
  // One bank per org (question_banks_organization_id_key, covering soft-deleted rows).
  // Look up without name/deleted_at filters so a mismatch fails with a clear diagnostic
  // instead of a 23505 insert collision. This prod importer never auto-restores a
  // soft-deleted bank — the operator decides.
  const { data: existing, error: lookupErr } = await db
    .from('question_banks')
    .select('id, name, deleted_at')
    .eq('organization_id', orgId)
    .maybeSingle()
  if (lookupErr) throw new Error(`Bank lookup failed: ${lookupErr.message}`)

  if (existing) {
    if (existing.deleted_at !== null) {
      throw new Error(
        `Org bank "${existing.name}" (${existing.id}) is soft-deleted — restore it manually before importing.`,
      )
    }
    if (existing.name !== BANK_NAME) {
      throw new Error(
        `Org already has bank "${existing.name}" (${existing.id}); expected "${BANK_NAME}" — one bank per org.`,
      )
    }
    console.log(`  Bank: ${BANK_NAME} (${existing.id})`)
    return existing.id as string
  }

  const { data, error } = await db
    .from('question_banks')
    .insert({ organization_id: orgId, name: BANK_NAME, created_by: userId })
    .select('id')
    .single()

  if (error) throw new Error(`Failed to create bank: ${error.message}`)
  console.log(`  Bank: ${BANK_NAME} (${data.id})`)
  return data.id as string
}

// ---------------------------------------------------------------------------
// Reference data: subject, topic, subtopic
// ---------------------------------------------------------------------------

type RefIds = {
  subjectId: string
  topicId: string | null
  subtopicId: string | null
}

// Parse folder path to extract topic/subtopic metadata
// e.g. "QDB/050-Meteorology/050-01 The atmosphere/050-01-01 - Composition..."
function parseFolderPath(baseDir: string) {
  const parts = baseDir.replace(/\\/g, '/').split('/')
  let topicCode: string | null = null
  let topicName: string | null = null
  let subtopicCode: string | null = null
  let subtopicName: string | null = null

  for (const part of parts) {
    // Match topic: "050-01 The atmosphere"
    const topicMatch = part.match(/^(\d{3}-\d{2})\s+(.+)$/)
    if (topicMatch) {
      // Capture groups are mandatory in the pattern, so a successful match always
      // populates both — the `?? null` fallback is a type-narrowing formality only.
      topicCode = topicMatch[1] ?? null
      topicName = topicMatch[2] ?? null
    }

    // Match subtopic: "050-01-01 - Composition, extent and vertical division"
    const subtopicMatch = part.match(/^(\d{3}-\d{2}-\d{2})\s+-\s+(.+)$/)
    if (subtopicMatch) {
      subtopicCode = subtopicMatch[1] ?? null
      subtopicName = subtopicMatch[2] ?? null
    }
  }

  return { topicCode, topicName, subtopicCode, subtopicName }
}

async function lookupSubject(db: AdminClient, code: string) {
  const { data, error } = await db
    .from('easa_subjects')
    .select('id')
    .eq('code', code)
    .is('deleted_at', null)
    .single()

  if (error || !data) {
    throw new Error(
      `Subject code '${code}' not found in database. Add it via /app/admin/syllabus first.`,
    )
  }
  return data.id as string
}

async function lookupTopic(db: AdminClient, subjectId: string, code: string) {
  const { data, error } = await db
    .from('easa_topics')
    .select('id')
    .eq('subject_id', subjectId)
    .eq('code', code)
    .is('deleted_at', null)
    .single()

  if (error || !data) {
    throw new Error(
      `Topic code '${code}' not found in database. Add it via /app/admin/syllabus first.`,
    )
  }
  return data.id as string
}

async function lookupSubtopic(db: AdminClient, topicId: string, code: string) {
  const { data, error } = await db
    .from('easa_subtopics')
    .select('id')
    .eq('topic_id', topicId)
    .eq('code', code)
    .is('deleted_at', null)
    .single()

  if (error || !data) {
    throw new Error(
      `Subtopic code '${code}' not found in database. Add it via /app/admin/syllabus first.`,
    )
  }
  return data.id as string
}

async function resolveRefs(
  db: AdminClient,
  question: ImportQuestion,
  folderMeta: ReturnType<typeof parseFolderPath>,
) {
  const subjectId = await lookupSubject(db, question.subject)
  const topicCode = question.topic ?? folderMeta.topicCode
  const topicId = topicCode ? await lookupTopic(db, subjectId, topicCode) : null
  return { subjectId, topicId, topicCode }
}

async function resolveSubtopic(
  db: AdminClient,
  topicId: string | null,
  topicCode: string | null | undefined,
  subtopicCode: string | null | undefined,
  cache: Map<string, string | null>,
): Promise<string | null> {
  if (!topicId) return null
  const key = subtopicCode ?? ''
  const cached = cache.get(key)
  if (cached !== undefined) return cached
  let subtopicId: string | null = null
  if (subtopicCode) {
    subtopicId = await lookupSubtopic(db, topicId, subtopicCode)
  } else {
    const { data: live, error } = await db
      .from('easa_subtopics')
      .select('code')
      .eq('topic_id', topicId)
      .is('deleted_at', null)
    if (error) throw new Error(`Subtopic lookup for topic '${topicCode}': ${error.message}`)
    if (live && live.length > 0) {
      throw new Error(
        `Topic '${topicCode}' has subtopics, so 'subtopic' is required — codes: ${live.map((r) => r.code).join(', ')}`,
      )
    }
  }
  cache.set(key, subtopicId)
  return subtopicId
}

// ---------------------------------------------------------------------------
// Image upload
// ---------------------------------------------------------------------------

async function ensureBucket(db: AdminClient) {
  const { data: buckets } = await db.storage.listBuckets()
  const exists = buckets?.some((b) => b.name === STORAGE_BUCKET)
  if (!exists) {
    const { error } = await db.storage.createBucket(STORAGE_BUCKET, { public: true })
    if (error && !error.message.includes('already exists')) {
      throw new Error(`Failed to create bucket: ${error.message}`)
    }
    console.log(`  Storage bucket created: ${STORAGE_BUCKET}`)
  }
}

async function uploadImage(
  db: AdminClient,
  baseDir: string,
  filename: string,
  subjectCode: string,
): Promise<string> {
  const localPath = join(baseDir, filename)
  if (!existsSync(localPath)) {
    console.warn(`  WARNING: Image not found: ${localPath}`)
    return filename // Return original filename as fallback
  }

  const fileBuffer = readFileSync(localPath)
  const storagePath = `${subjectCode}/${filename}`

  const { error } = await db.storage.from(STORAGE_BUCKET).upload(storagePath, fileBuffer, {
    contentType: guessContentType(filename),
    upsert: true,
  })

  if (error) {
    console.warn(`  WARNING: Upload failed for ${filename}: ${error.message}`)
    return filename
  }

  const { data } = db.storage.from(STORAGE_BUCKET).getPublicUrl(storagePath)
  return data.publicUrl
}

function guessContentType(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase()
  const types: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
  }
  return types[ext ?? ''] ?? 'application/octet-stream'
}

// ---------------------------------------------------------------------------
// Question insert
// ---------------------------------------------------------------------------

async function insertQuestion(
  db: AdminClient,
  opts: {
    orgId: string
    bankId: string
    userId: string
    question: ImportQuestion
    refs: RefIds
    questionImageUrl: string | null
    explanationImageUrl: string | null
  },
) {
  const { orgId, bankId, userId, question, refs } = opts

  if (!refs.topicId) {
    throw new Error(`Q${question.question_number}: topic_id is required but missing`)
  }

  // Dedup by question_number within the same bank. The `{ error }` check is load-bearing, not
  // ceremony: PostgREST returns 200 with data:null on a failed read, which is indistinguishable
  // from "no match", so the importer falls through to the INSERT below. It does NOT create a
  // duplicate — idx_questions_bank_number is UNIQUE (bank_id, question_number) WHERE deleted_at
  // IS NULL AND question_number IS NOT NULL, and this importer always sets question_number and
  // always inserts live rows, so both predicates hold. It trips that index and surfaces an
  // opaque 23505 instead of naming the read that actually failed. Reachable causes here are
  // transport failure, a missing table grant, and PostgREST/schema errors — NOT RLS,
  // since this client holds the service-role key and so
  // BYPASSRLS. (code-style.md §5, whose rule text names RLS because it is written for the
  // app-layer anon/authenticated client.)
  const { data: existing, error: existingError } = await db
    .from('questions')
    .select('id')
    .eq('bank_id', bankId)
    .eq('question_number', question.question_number)
    .is('deleted_at', null)
    .limit(1)
  if (existingError) {
    throw new Error(`Dedup lookup failed for ${question.question_number}: ${existingError.message}`)
  }

  const existingMatch = existing?.[0]
  if (existingMatch) {
    return { status: 'skipped' as const, id: existingMatch.id }
  }

  const { data, error } = await db
    .from('questions')
    .insert({
      organization_id: orgId,
      bank_id: bankId,
      question_number: question.question_number,
      subject_id: refs.subjectId,
      topic_id: refs.topicId,
      subtopic_id: refs.subtopicId,
      lo_reference: question.lo_reference,
      question_text: question.question_text,
      question_image_url: opts.questionImageUrl,
      // options[] is {id, text}[] — plain JSON-serializable data; the jsonb column type is Json.
      options: question.options as unknown as Json,
      correct_option_id: question.correct_option_id,
      explanation_text: question.explanation_text,
      explanation_image_url: opts.explanationImageUrl,
      difficulty: question.difficulty ?? 'medium',
      status: 'active',
      created_by: userId,
    })
    .select('id')
    .single()

  if (error)
    throw new Error(`Failed to insert question ${question.question_number}: ${error.message}`)
  return { status: 'inserted' as const, id: data.id }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const { file, baseDir } = parseArgs()
  console.log(`\nImporting questions from: ${file}`)
  console.log(`Image base dir: ${baseDir}\n`)

  // Load and validate JSON
  const raw = readFileSync(file, 'utf-8')
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (err) {
    throw new Error(`${file}: invalid JSON — ${err instanceof Error ? err.message : String(err)}`)
  }
  const result = ImportFileSchema.safeParse(parsed)

  if (!result.success) {
    console.error('Validation errors:')
    for (const issue of result.error.issues) {
      console.error(`  [${issue.path.join('.')}] ${issue.message}`)
    }
    process.exit(1)
  }

  const questions = result.data
  console.log(`Validated ${questions.length} questions\n`)

  // Init
  const db = createAdminClient()
  const folderMeta = parseFolderPath(baseDir)

  const subjects = new Set(questions.map((q) => q.subject))
  if (subjects.size > 1) {
    console.error(
      `Questions reference multiple subjects: ${[...subjects].join(', ')}.\nImport one subject per file. Split the JSON and re-run.`,
    )
    process.exit(1)
  }
  const topics = new Set(questions.map((q) => q.topic ?? folderMeta.topicCode))
  if (topics.size > 1) {
    console.error(
      `Questions reference multiple topics: ${[...topics].map((t) => t ?? '(none)').join(', ')}.\nImport one topic per file. Split the JSON and re-run.`,
    )
    process.exit(1)
  }

  console.log('Reference data:')
  const firstQuestion = questions[0]
  if (!firstQuestion) {
    throw new Error(`${file}: no questions after validation (unreachable — schema requires min 1)`)
  }
  const { subjectId, topicId, topicCode } = await resolveRefs(db, firstQuestion, folderMeta)
  console.log(`  Subject: ${firstQuestion.subject} → ${subjectId}`)
  if (topicId) console.log(`  Topic: ${topicCode} → ${topicId}`)
  const subtopicCache = new Map<string, string | null>()
  const refsByQuestion = new Map<ImportQuestion, RefIds>()
  const refErrors: string[] = []
  for (const q of questions) {
    try {
      const subtopicId = await resolveSubtopic(
        db,
        topicId,
        topicCode,
        q.subtopic ?? folderMeta.subtopicCode,
        subtopicCache,
      )
      refsByQuestion.set(q, { subjectId, topicId, subtopicId })
    } catch (err) {
      refErrors.push(`Q${q.question_number}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  if (refErrors.length > 0) {
    console.error(`Subtopic resolution failed, nothing written:\n  ${refErrors.join('\n  ')}`)
    process.exit(1)
  }
  console.log()

  // Bootstrap
  console.log('Bootstrap:')
  const orgId = await bootstrapOrg(db)
  const userId = await bootstrapUser(db, orgId)
  const bankId = await bootstrapBank(db, orgId, userId)
  await ensureBucket(db)
  console.log()

  // Import questions
  console.log('Importing questions:')
  let inserted = 0
  let skipped = 0
  let errors = 0

  for (const question of questions) {
    try {
      // Upload images if present
      let questionImageUrl: string | null = null
      let explanationImageUrl: string | null = null

      if (question.question_image_url) {
        questionImageUrl = await uploadImage(
          db,
          baseDir,
          question.question_image_url,
          question.subject,
        )
      }
      if (question.explanation_image_url) {
        explanationImageUrl = await uploadImage(
          db,
          baseDir,
          question.explanation_image_url,
          question.subject,
        )
      }

      const refs = refsByQuestion.get(question)
      if (!refs) throw new Error(`Unresolved refs for ${question.question_number}`)
      const res = await insertQuestion(db, {
        orgId,
        bankId,
        userId,
        question,
        refs,
        questionImageUrl,
        explanationImageUrl,
      })

      if (res.status === 'inserted') {
        inserted++
        console.log(`  ✓ Q${question.question_number} inserted`)
      } else {
        skipped++
        console.log(`  - Q${question.question_number} skipped (exists)`)
      }
    } catch (err) {
      errors++
      const msg = err instanceof Error ? err.message : String(err)
      console.error(`  ✗ Q${question.question_number} error: ${msg}`)
    }
  }

  // Summary
  console.log('\n--- Summary ---')
  console.log(`  Inserted: ${inserted}`)
  console.log(`  Skipped:  ${skipped}`)
  console.log(`  Errors:   ${errors}`)
  console.log(`  Total:    ${questions.length}\n`)

  // Exit non-zero when anything failed. The per-question catch above only counts, so without this
  // any of the causes the dedup-read check names — a transport failure, a missing table grant, a
  // PostgREST/schema error — fails EVERY question, prints 40 red lines, and still reports success
  // to CI and to any
  // `&&` chain. `exitCode`, not `exit()`: the latter truncates buffered stdout and would cut the
  // summary that explains what went wrong. Same pattern and same reasoning as
  // import-vfr-rt-content.ts's drift exit.
  if (errors > 0) {
    console.error(`  ${errors} question(s) failed — exiting non-zero.`)
    process.exitCode = 1
  }
}

main().catch((err) => {
  console.error('Fatal error:', err)
  process.exit(1)
})
