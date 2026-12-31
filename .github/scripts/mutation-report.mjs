// Markdown PR comment from Stryker JSON reports (mutation-testing-report-schema).
// CLI: node mutation-report.mjs --run-url <u> --head-sha <sha> <label>=<json path> ...

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const MARKER = '<!-- mutation-report -->'
const BUDGET = 60000
const REPLACEMENT_MAX = 200
const SURVIVOR_STATUSES = new Set(['Survived', 'NoCoverage'])

const entity = (c) => `&#${c.charCodeAt(0)};`

function escapeCell(text) {
  return String(text)
    .replace(/\r?\n/g, ' ')
    .replace(/[!-/:-@[-`{-~]/g, entity)
}

// Location and mutator cells keep `.` and `/` literal so paths stay readable.
function cell(text) {
  return String(text)
    .replace(/\r?\n/g, ' ')
    .replace(/[!-\-:-@[-`{-~]/g, entity)
}

function replacementCell(replacement) {
  const text = String(replacement ?? '')
  const cut = text.length > REPLACEMENT_MAX ? `${text.slice(0, REPLACEMENT_MAX)}…` : text
  return `<code>${escapeCell(cut)}</code>`
}

function collect(report) {
  const counts = { Killed: 0, Survived: 0, NoCoverage: 0, Timeout: 0 }
  const rows = []
  for (const [path, file] of Object.entries(report.files)) {
    for (const m of file?.mutants ?? []) {
      if (m.status in counts) counts[m.status] += 1
      if (SURVIVOR_STATUSES.has(m.status)) {
        rows.push({
          path,
          line: m.location?.start?.line ?? 0,
          mutator: m.mutatorName ?? '',
          status: m.status,
          replacement: m.replacement,
        })
      }
    }
  }
  return { counts, rows }
}

function score(c) {
  const valid = c.Killed + c.Timeout + c.Survived + c.NoCoverage
  return valid === 0 ? 'n/a' : (((c.Killed + c.Timeout) / valid) * 100).toFixed(2)
}

function summaryRow(label, parsed, status) {
  if (status === 'none') return `| ${label} | nothing to mutate | | | | |`
  if (status === 'failed') return `| ${label} | failed or timed out | | | | |`
  if (!parsed) return `| ${label} | no report | | | | |`
  const c = parsed.counts
  return `| ${label} | ${c.Killed} | ${c.Survived} | ${c.NoCoverage} | ${c.Timeout} | ${score(c)} |`
}

function cmp(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

function sortRows(rows) {
  return rows.sort(
    (a, b) =>
      cmp(a.label, b.label) || cmp(a.path, b.path) || a.line - b.line || cmp(a.mutator, b.mutator),
  )
}

function formatRow(r) {
  return `| ${r.label} | ${cell(r.path)}:${r.line} | ${cell(r.mutator)} | ${r.status} | ${replacementCell(r.replacement)} |`
}

function takeRows(rows, cap, used) {
  const taken = []
  let size = used
  for (const r of rows.slice(0, cap)) {
    const text = formatRow(r)
    if (size + text.length + 1 > BUDGET) break
    taken.push(text)
    size += text.length + 1
  }
  return taken
}

export function buildReport(entries, { runUrl, headSha, cap = 50 } = {}) {
  const sorted = [...entries].sort((a, b) => cmp(a.label, b.label))
  const parsed = sorted.map((e) => ({
    label: e.label,
    status: e.status,
    data:
      e.status !== 'none' &&
      e.status !== 'failed' &&
      e.report?.files &&
      typeof e.report === 'object'
        ? collect(e.report)
        : null,
  }))
  const head = [
    MARKER,
    `head: ${headSha || 'unknown'}`,
    '',
    '## Mutation report (changed lines in the mutation scope)',
    '',
    '| Package | Killed | Survived | NoCoverage | Timeout | Score % |',
    '|---|---|---|---|---|---|',
    ...parsed.map((p) => summaryRow(p.label, p.data, p.status)),
    '',
  ]
  const rows = sortRows(
    parsed.flatMap((p) => (p.data ? p.data.rows.map((r) => ({ ...r, label: p.label })) : [])),
  )
  const tail = [`Run: ${runUrl || 'n/a'}`]
  if (rows.length === 0) return [...head, 'No surviving mutants.', '', ...tail, ''].join('\n')
  const tableHead = [
    '| Package | Location | Mutator | Status | Replacement |',
    '|---|---|---|---|---|',
  ]
  const used = [...head, ...tableHead, ...tail].join('\n').length + 200
  const shown = takeRows(rows, cap, used)
  const more = rows.length - shown.length
  const moreLine = more > 0 ? [`${more} more — see the run artifacts.`, ''] : []
  return [...head, ...tableHead, ...shown, '', ...moreLine, ...tail, ''].join('\n')
}

function readReport(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

const STATUSES = new Set(['none', 'ran', 'failed'])

function readStatus(jsonPath) {
  try {
    const v = readFileSync(join(dirname(jsonPath), 'status.txt'), 'utf8').trim()
    return STATUSES.has(v) ? v : undefined
  } catch {
    return undefined
  }
}

function parseArgs(argv) {
  const opts = { runUrl: '', headSha: '', entries: [] }
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--run-url') opts.runUrl = argv[++i] ?? ''
    else if (argv[i] === '--head-sha') opts.headSha = argv[++i] ?? ''
    else if (argv[i].includes('=')) {
      const at = argv[i].indexOf('=')
      const path = argv[i].slice(at + 1)
      opts.entries.push({
        label: argv[i].slice(0, at),
        report: readReport(path),
        status: readStatus(path),
      })
    }
  }
  return opts
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { entries, runUrl, headSha } = parseArgs(process.argv.slice(2))
  process.stdout.write(buildReport(entries, { runUrl, headSha }))
}
