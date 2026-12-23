// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const BIOME_BIN = path.join(REPO_ROOT, 'node_modules/.bin/biome')
const QUESTION_PLUGIN_MARK = 'R-ASSESS-01'
const DATE_PLUGIN_MARK = 'formatUtc'
const QUERIES_DIR = 'apps/web/lib/queries'

type Sample = { name: string; code: string }

const read = (code: string): string => `export const result = ${code}\n`

const REPORTED: Sample[] = [
  { name: 'star', code: read(`supabase.from('questions').select('*')`) },
  { name: 'empty select', code: read(`supabase.from('questions').select()`) },
  { name: 'id and star', code: read(`supabase.from('questions').select('id, *')`) },
  {
    name: 'double quotes with correct_option_id',
    code: read(`supabase.from("questions").select("id, correct_option_id")`),
  },
  {
    name: 'template with explanation_text',
    code: read('supabase.from(`questions`).select(`id, explanation_text`)'),
  },
  {
    name: 'template with interpolation',
    code: read('supabase.from(`questions`).select(`id, $' + '{COLS}`)'),
  },
  { name: 'variable columns', code: read(`supabase.from('questions').select(COLS)`) },
  {
    name: 'concatenated columns',
    code: read(`supabase.from('questions').select('id, ' + COLS)`),
  },
  { name: 'generic star', code: read(`supabase.from('questions').select<Row>('*')`) },
  {
    name: 'cast columns',
    code: read(`supabase.from('questions').select('id' as string)`),
  },
  {
    name: 'alias of correct_option_id',
    code: read(`supabase.from('questions').select('id, answer:correct_option_id')`),
  },
  {
    name: 'unknown new column',
    code: read(`supabase.from('questions').select('id, brand_new_column')`),
  },
  {
    name: 'multi-line with blanks_config',
    code: read(`supabase
  .from('questions')
  .select(
    'id, blanks_config',
  )`),
  },
  {
    name: 'filter between from and select star',
    code: read(`supabase.from('questions').eq('id', 1).select('*')`),
  },
  {
    name: 'insert then select star',
    code: read(`supabase.from('questions').insert(row).select('*')`),
  },
  {
    name: 'questions inside quiz_sessions read',
    code: read(`supabase.from('quiz_sessions').select('id, questions(explanation_text)')`),
  },
  {
    name: 'aliased inner join with star',
    code: read(`supabase.from('quiz_sessions').select('id, q:questions!inner(*)')`),
  },
  {
    name: 'inner join of questions',
    code: read(`supabase.from('quiz_sessions').select('questions!inner(id)')`),
  },
  {
    name: 'foreign key hint of questions',
    code: read(`supabase.from('quiz_sessions').select('questions!fk_2(id)')`),
  },
  {
    name: 'foreign key column embed with explanation_text',
    code: read(`supabase.from('quiz_session_answers').select('id, question_id(explanation_text)')`),
  },
  {
    name: 'aliased inner join on the foreign key column',
    code: read(`supabase.from('quiz_session_answers').select('id, q:question_id!inner(id)')`),
  },
  {
    name: 'embed by constraint name',
    code: read(
      `supabase.from('quiz_session_answers').select('id, quiz_session_answers_question_id_fkey(id)')`,
    ),
  },
  {
    name: 'optional chain select with explanation_text',
    code: read(`supabase.from('questions')?.select('id, explanation_text')`),
  },
  {
    name: 'optional chain generic star',
    code: read(`supabase.from('questions')?.select<Row>('*')`),
  },
  {
    name: 'optional chain on the client with star',
    code: read(`db?.from('questions').select('*')`),
  },
  {
    name: 'generic select of questions inside quiz_sessions',
    code: read(`supabase.from('quiz_sessions').select<Row>('questions(id)')`),
  },
  {
    name: 'quoted questions embed with explanation_text',
    code: read(`supabase.from('quiz_session_answers').select('id, "questions"(explanation_text)')`),
  },
  {
    name: 'quoted question_id embed with escaped double quotes',
    code: read(`supabase.from('quiz_session_answers').select("id, \\"question_id\\"(id)")`),
  },
  {
    name: 'quoted aliased inner join in a template',
    code: read('supabase.from(\'quiz_session_answers\').select(`id, q:"questions"!inner(id)`)'),
  },
  {
    name: 'quoted constraint name embed',
    code: read(
      `supabase.from('quiz_session_answers').select('id, "quiz_session_answers_question_id_fkey"(id)')`,
    ),
  },
  {
    name: 'quoted questions embed with quoted hint',
    code: read(`supabase.from('quiz_sessions').select('id, "questions"!"fk_2"(id)')`),
  },
  {
    name: 'quoted questions embed with quoted hint and escaped double quotes',
    code: read(`supabase.from('quiz_sessions').select("id, \\"questions\\"!\\"fk_2\\"(id)")`),
  },
  {
    name: 'questions table with as const and explanation_text',
    code: read(`supabase.from('questions' as const).select('id, explanation_text')`),
  },
  {
    name: 'questions table with as literal type and star',
    code: read(`supabase.from('questions' as 'questions').select('*')`),
  },
  {
    name: 'questions with a space before the inner hint',
    code: read(`supabase.from('quiz_sessions').select('id, questions !inner(explanation_text)')`),
  },
  {
    name: 'questions with a space after the bang and before the parenthesis',
    code: read(`supabase.from('quiz_sessions').select('id, questions! inner (id)')`),
  },
  {
    name: 'question_id with a space before the inner hint',
    code: read(`supabase.from('quiz_sessions').select('id, question_id !inner(id)')`),
  },
  {
    name: 'quoted questions with spaces around a quoted hint',
    code: read(`supabase.from('quiz_sessions').select('id, "questions" ! "fk_2" (id)')`),
  },
  {
    name: 'questions with a line break and spaces before the hint in a template',
    code: read("supabase.from('quiz_sessions').select(`id,\n  questions\n  !inner (id)`)"),
  },
]

const NOT_REPORTED: Sample[] = [
  {
    name: 'six permitted columns with in filter',
    code: read(
      `supabase.from('questions').select('id, question_text, question_number, options, question_image_url, question_type').in('id', ids)`,
    ),
  },
  {
    name: 'id and options with eq',
    code: read(`supabase.from('questions').select('id, options').eq('id', 1)`),
  },
  {
    name: 'id with count option',
    code: read(`supabase.from('questions').select('id', { count: 'exact' })`),
  },
  {
    name: 'id with count option over several lines and trailing comma',
    code: read(`supabase
  .from('questions')
  .select('id', {
    count: 'exact',
    head: true,
  },
  )`),
  },
  { name: 'star on subjects', code: read(`supabase.from('subjects').select('*')`) },
  {
    name: 'star on questions_archive',
    code: read(`supabase.from('questions_archive').select('*')`),
  },
  { name: 'id on quiz_sessions', code: read(`supabase.from('quiz_sessions').select('id')`) },
  {
    name: 'generic select of a permitted column',
    code: read(`supabase.from('questions').select<Row>('id')`),
  },
  {
    name: 'optional chain select of a permitted column',
    code: read(`supabase.from('questions')?.select('id')`),
  },
  {
    name: 'question_id column on quiz_session_answers',
    code: read(`supabase.from('quiz_session_answers').select('question_id')`),
  },
  {
    name: 'question_id column beside another embed',
    code: read(`supabase.from('quiz_session_answers').select('question_id, subjects(id)')`),
  },
  {
    name: 'exam_questions embed on quiz_sessions',
    code: read(`supabase.from('quiz_sessions').select('exam_questions(id)')`),
  },
  {
    name: 'bare questions word without embed',
    code: read(`supabase.from('quiz_sessions').select('id, questions')`),
  },
  {
    name: 'optional chain star on quiz_sessions',
    code: read(`supabase.from('quiz_sessions')?.select('*')`),
  },
  {
    name: 'question_id as an rpc argument',
    code: read(`supabase.rpc('x', { question_id: 1 }).select('id')`),
  },
  {
    name: 'filter on a closed column name',
    code: read(`supabase.from('quiz_sessions').select('id').eq('explanation_text', x)`),
  },
  {
    name: 'questions table with as const and a permitted column',
    code: read(`supabase.from('questions' as const).select('id')`),
  },
  {
    name: 'quoted question_id column alone',
    code: read(`supabase.from('quiz_session_answers').select('"question_id"')`),
  },
  {
    name: 'quoted question_id column beside another embed',
    code: read(`supabase.from('quiz_session_answers').select('"question_id", subjects(id)')`),
  },
  {
    name: 'quoted exam_questions embed on quiz_sessions',
    code: read(`supabase.from('quiz_sessions').select('id, "exam_questions"(id)')`),
  },
  {
    name: 'star on subjects with as const',
    code: read(`supabase.from('subjects' as const).select('*')`),
  },
  {
    name: 'star on questions_archive with as const',
    code: read(`supabase.from('questions_archive' as const).select('*')`),
  },
  {
    name: 'question_id column before a spaced embed of subjects',
    code: read(`supabase.from('quiz_sessions').select('id, question_id , subjects !inner(id)')`),
  },
  {
    name: 'exam_questions embed with a space before the inner hint',
    code: read(`supabase.from('quiz_sessions').select('id, exam_questions !inner(id)')`),
  },
]

const STAR_READ = read(`supabase.from('questions').select('*')`)
const CONTROL_FILE = `${QUERIES_DIR}/control-star.ts`
const slug = (prefix: string, name: string): string =>
  `${QUERIES_DIR}/${prefix}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.ts`

const PATH_CASES: { path: string; reported: boolean }[] = [
  { path: 'apps/web/app/app/quiz/sample.ts', reported: true },
  { path: 'apps/web/app/app/admin/students/sample.ts', reported: true },
  { path: 'apps/web/components/sample.tsx', reported: true },
  { path: 'apps/web/app/app/admin/questions/sample.ts', reported: false },
  { path: 'apps/web/lib/queries/admin-report-helpers.ts', reported: false },
  { path: 'apps/web/lib/sample.test.ts', reported: false },
  { path: 'apps/web/app/app/quiz/sample.tsx', reported: true },
  { path: 'apps/web/components/sample.ts', reported: true },
  { path: 'apps/web/lib/sample.tsx', reported: true },
  { path: 'apps/web/lib/sample.spec.ts', reported: false },
]

let workDir = ''
const questionReads = new Set<string>()
const dateReads = new Set<string>()
let ran = false

function writeSample(relPath: string, code: string): void {
  const full = path.join(workDir, relPath)
  mkdirSync(path.dirname(full), { recursive: true })
  writeFileSync(full, code)
}

type Diagnostic = { category?: string; message?: string; location?: { path?: unknown } }

function locationPath(d: Diagnostic): string {
  const p = d.location?.path
  if (typeof p === 'string') return p
  if (p && typeof p === 'object' && 'file' in p && typeof p.file === 'string') return p.file
  return ''
}

function runBiome(): Diagnostic[] {
  let stdout = ''
  try {
    stdout = execFileSync(
      BIOME_BIN,
      ['lint', '--vcs-enabled=false', '--max-diagnostics=none', '--reporter=json', '.'],
      { cwd: workDir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    )
  } catch (error) {
    // Biome exits non-zero when it reports errors; the JSON is still on stdout.
    const out = (error as { stdout?: unknown }).stdout
    if (typeof out !== 'string' || out === '') throw error
    stdout = out
  }
  const parsed: unknown = JSON.parse(stdout.slice(stdout.indexOf('{')))
  const list = (parsed as { diagnostics?: unknown }).diagnostics
  if (!Array.isArray(list)) throw new Error('Biome JSON has no diagnostics array')
  return list as Diagnostic[]
}

beforeAll(() => {
  workDir = mkdtempSync(path.join(tmpdir(), 'question-key-read-lint-'))
  cpSync(path.join(REPO_ROOT, 'biome.json'), path.join(workDir, 'biome.json'))
  cpSync(path.join(REPO_ROOT, 'biome-plugins'), path.join(workDir, 'biome-plugins'), {
    recursive: true,
  })
  writeSample(CONTROL_FILE, STAR_READ)
  for (const s of REPORTED) writeSample(slug('reported', s.name), s.code)
  for (const s of NOT_REPORTED) writeSample(slug('clean', s.name), s.code)
  for (const c of PATH_CASES) writeSample(c.path, STAR_READ)
  writeSample('apps/web/lib/sample.ts', 'export const d = new Date().toLocaleDateString()\n')

  for (const d of runBiome()) {
    if (d.category !== 'plugin') continue
    const file = locationPath(d)
    const message = d.message ?? ''
    if (message.includes(QUESTION_PLUGIN_MARK)) questionReads.add(file)
    if (message.includes(DATE_PLUGIN_MARK)) dateReads.add(file)
  }
  ran = true
})

afterAll(() => {
  if (workDir) rmSync(workDir, { recursive: true, force: true })
})

describe('question key read lint', () => {
  it('runs the Biome binary of the repo on the samples', () => {
    expect(ran).toBe(true)
  })

  describe('reports a read of questions that is not a plain list of permitted columns', () => {
    it.each(REPORTED)('reports $name', ({ name }) => {
      expect(questionReads.has(slug('reported', name))).toBe(true)
    })
  })

  describe('leaves permitted reads alone', () => {
    it.each(NOT_REPORTED)('does not report $name', ({ name }) => {
      // The control read proves that the plugin is active before a silence counts.
      expect(questionReads.has(CONTROL_FILE)).toBe(true)
      expect(questionReads.has(slug('clean', name))).toBe(false)
    })
  })

  describe('applies by path', () => {
    it.each(PATH_CASES)('reports a star read at $path: $reported', ({ path: p, reported }) => {
      expect(questionReads.has(CONTROL_FILE)).toBe(true)
      expect(questionReads.has(p)).toBe(reported)
    })
  })

  it('keeps the date plugin working beside the question plugin', () => {
    expect(dateReads.has('apps/web/lib/sample.ts')).toBe(true)
  })
})
