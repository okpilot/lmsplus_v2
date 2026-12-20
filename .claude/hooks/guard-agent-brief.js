#!/usr/bin/env node
/**
 * PreToolUse guard for the Agent tool (enforces Decision 92; recorded as Decision 93).
 * Blocks a brief to a gated agent (role gate-round, conditional, tests-first or pre-execution) unless it matches
 * that type's template in
 * `.claude/hooks/gate-briefs.json` EXACTLY, after trimming trailing whitespace off the
 * whole prompt. Only round, PR number, branch and plan may vary — `.claude/skills/review-gate/agent-workflow.md § Gate reviewer agent integration`.
 *
 * Claude Code delivers the hook payload on STDIN as JSON:
 *   {"cwd":"...","tool_name":"Agent","tool_input":{"subagent_type":"...","prompt":"...",
 *    "description":"...","isolation":"worktree","model":"...","run_in_background":false}}
 * Also gates `SendMessage` (Decision 94) — same PreToolUse channel, a different shape:
 *   {"session_id":"...","transcript_path":"...","tool_name":"SendMessage",
 *    "tool_input":{"to":"...","message":"..."}}
 * Any other Agent prompt or SendMessage containing a gate template's opening is blocked
 * (Decision 95) — a gate brief goes only to its gated type.
 * Reference pattern: .claude/hooks/guard-bash.js (stdin accumulate + parse on 'end').
 */

const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

/** Repo root — never the stdin `cwd`, which is the orchestrator's
 * own shell directory and has no fixed relationship to the repo. `GUARD_AGENT_BRIEF_ROOT` lets
 * the test suite point this at a throwaway fixture root — production callers never set it. */
// biome-ignore lint/suspicious/noUndeclaredEnvVars: not a Turborepo task — runs outside turbo.
const REPO_ROOT = process.env.GUARD_AGENT_BRIEF_ROOT || path.join(__dirname, '..', '..')
const TEMPLATES_PATH = path.join(REPO_ROOT, '.claude', 'hooks', 'gate-briefs.json')
/** Every `.claude/pipeline.json` agent with one of these roles (gate-round, conditional, tests-first, pre-execution) must have a template. */
const PIPELINE_PATH = path.join(REPO_ROOT, '.claude', 'pipeline.json')
const GATED_ROLES = new Set(['gate-round', 'conditional', 'tests-first', 'pre-execution'])

/** Regex-escape a literal chunk of a template. */
function escapeRe(t) {
  return t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Character classes for each placeholder — `.claude/hooks/gate-briefs.json` `_`. */
const PLACEHOLDER_PATTERNS = {
  round: '(?:\\d+|after-loop)',
  pr: '(?:#\\d+|none)',
  branch: '[A-Za-z0-9._/-]+',
  plan: '\\.work/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\\.md',
}
const PLACEHOLDER_RE = /\{(round|pr|branch|plan)\}/g

/** SendMessage `to` shape for an agent id (`.meta.json` filename suffix) — never a name or `main`. */
const AGENT_ID_RE = /^a[0-9a-f]{16}$/

/**
 * Build an anchored regex from a template string. A placeholder repeated in one template
 * binds the same value — the first occurrence is a named group, every later one a backreference.
 */
function buildTemplateRegex(template) {
  const seen = new Set()
  let pattern = '^'
  let lastIndex = 0
  PLACEHOLDER_RE.lastIndex = 0
  let m = PLACEHOLDER_RE.exec(template)
  while (m !== null) {
    pattern += escapeRe(template.slice(lastIndex, m.index))
    const name = m[1]
    if (seen.has(name)) {
      pattern += `\\k<${name}>`
    } else {
      seen.add(name)
      pattern += `(?<${name}>${PLACEHOLDER_PATTERNS[name]})`
    }
    lastIndex = PLACEHOLDER_RE.lastIndex
    m = PLACEHOLDER_RE.exec(template)
  }
  pattern += escapeRe(template.slice(lastIndex))
  pattern += '$'
  return new RegExp(pattern)
}

function allow() {
  process.exit(0) // Allow
}

/** Human-readable cause per `checkBrief` block reason — keeps stderr naming the actual defect
 * instead of always claiming a template mismatch. */
const BLOCK_MESSAGES = {
  mismatch: 'does not match its required template',
  branch: 'names a {branch} that is not a local branch (refs/heads/<branch>)',
  plan: 'names a {plan} that is not a regular file inside .work/',
  isolation: 'requires isolation: "worktree"',
  model: 'requires model omitted or its pipeline.json alias',
  name: 'must not carry a name — a named gated agent could be resumed by SendMessage to that name',
  'worktree-forbidden':
    'must not use isolation: "worktree" — only code-review-skill is dispatched into an isolated worktree (`.claude/skills/review-gate/agent-code-review.md` § Dispatch); a worktree for any other gated type is cut at origin/master, without the branch commits or the gitignored .work/',
  'sendmessage-unresolved':
    'targets an agent id whose type cannot be resolved (missing transcript_path/session_id, or an unreadable meta.json) — fails closed',
  'sendmessage-gated':
    'targets an agent id whose type is gated — a gated agent takes no message outside its own template-checked brief',
  'templates-unreadable':
    'cannot be checked — .claude/hooks/gate-briefs.json supplies no gate template openings; fails closed',
  'gate-brief-ungated':
    'contains a gate-reviewer brief sent to an ungated recipient — dispatch it through the matching gated subagent_type instead',
}

function block(type, reason, template) {
  process.stderr.write(`BLOCKED: ${type} brief ${BLOCK_MESSAGES[reason]}\n`)
  if (reason === 'mismatch') process.stderr.write(`Expected:\n${template}\n`)
  process.exit(2) // Exit code 2 = block the tool call
}

/** `{branch}` must name an existing local branch — a free-text value could carry steering.
 * A git fault reads as absent, so it blocks. */
function branchExists(branch) {
  try {
    execFileSync(
      'git',
      ['-C', REPO_ROOT, 'show-ref', '--verify', '--quiet', `refs/heads/${branch}`],
      {
        stdio: 'ignore',
      },
    )
    return true
  } catch {
    return false
  }
}

/** `{plan}` must resolve to a regular file inside `<repo>/.work/` — symlinks out and
 * directories fail. Any fault reads as absent, so it blocks. */
function planExists(plan) {
  try {
    const workDir = fs.realpathSync(path.join(REPO_ROOT, '.work'))
    const real = fs.realpathSync(path.join(REPO_ROOT, plan))
    return real.startsWith(workDir + path.sep) && fs.statSync(real).isFile()
  } catch {
    return false
  }
}

/** Parses the hook's stdin JSON payload. Returns `undefined` on invalid JSON — caller is
 * responsible for the fail-open stderr write and exit. */
function parsePayload(input) {
  try {
    return JSON.parse(input)
  } catch {
    return undefined
  }
}

/** Validates one Agent-tool brief against its gated template (`templates[subagentType]`).
 * Returns `null` when the call is allowed (non-gated type, or every check passes), or
 * `{ reason, template }` when it must be blocked — `reason` is one of the `BLOCK_MESSAGES` keys. */
function checkBrief(toolInput, templates, agents) {
  const subagentType = toolInput?.subagent_type
  const template = templates[subagentType]
  if (typeof template !== 'string') return null // not a gated type

  const rawPrompt = toolInput?.prompt
  const prompt = typeof rawPrompt === 'string' ? rawPrompt.trimEnd() : ''
  const re = buildTemplateRegex(template)
  const m = re.exec(prompt)
  if (!m) return { reason: 'mismatch', template }

  if (!branchExists(m.groups?.branch)) return { reason: 'branch', template }
  if (m.groups?.plan !== undefined && !planExists(m.groups.plan)) {
    return { reason: 'plan', template }
  }

  const reason = dispatchReason(subagentType, toolInput, agents)
  return reason ? { reason, template } : null
}

/** Only code-review-skill is dispatched into a worktree (`.claude/skills/review-gate/agent-code-review.md` § Dispatch) — it
 * is cut at origin/master, which lacks the branch commits and the gitignored .work/ every
 * OTHER gated type reads. The `model` param, when given, must equal the dispatched type's
 * own `pipeline.json` alias — checked for every gated type, not only code-review-skill.
 * Returns a `BLOCK_MESSAGES` key, or `null`. */
function dispatchReason(subagentType, toolInput, agents) {
  if (subagentType === 'code-review-skill') {
    if (toolInput?.isolation !== 'worktree') return 'isolation'
  } else if (toolInput?.isolation === 'worktree') {
    return 'worktree-forbidden'
  }
  if (toolInput?.name !== undefined) return 'name'
  const model = toolInput?.model
  const expected = agents?.[subagentType]?.model
  if (model !== undefined && model !== expected) return 'model'
  return null
}

/** Templates plus the pipeline's `agents` map for a `subagentType`, and whether it is gated (a
 * `pipeline.json` gate role, or a template key). Fails closed for a gated type whose template cannot be read, and for an untemplated type when
 * `pipeline.json` cannot be read to tell. */
function loadTemplates(subagentType) {
  const templates = readTemplates()
  const agents = objectOrUndefined(readJson(PIPELINE_PATH)?.agents)
  const gated =
    GATED_ROLES.has(agents?.[subagentType]?.role) || Object.hasOwn(templates ?? {}, subagentType)
  if (!gated) {
    if (!agents) blockLoad(`cannot read ${PIPELINE_PATH} to tell whether ${subagentType} is gated`)
    return { templates, agents, gated: false }
  }
  if (!templates) blockLoad(`${TEMPLATES_PATH} has no "templates" object`)
  const template = templates[subagentType]
  if (typeof template !== 'string' || template === '') {
    blockLoad(`${TEMPLATES_PATH} has no template for gated type ${subagentType}`)
  }
  return { templates, agents, gated: true }
}

function readTemplates() {
  return objectOrUndefined(readJson(TEMPLATES_PATH)?.templates)
}

/** Each template's text before its first `{placeholder}` — the fixed opening of a gate brief. */
function gatePrefixes(templates) {
  return Object.values(templates ?? {})
    .filter((t) => typeof t === 'string')
    .map((t) => t.split('{')[0])
    .filter((p) => p !== '')
}

/** Case- and whitespace-folded text, so a re-cased or re-spaced brief still matches. */
function foldBrief(text) {
  return text.toLowerCase().replace(/\s+/g, ' ')
}

/** `'gate-brief-ungated'` when `text` contains any gate brief's opening (case and whitespace
 * folded), `'templates-unreadable'` when the templates supply no opening to check against, else
 * `null`. */
function gateBriefReason(text, templates) {
  const prefixes = gatePrefixes(templates).map(foldBrief)
  if (prefixes.length === 0) return 'templates-unreadable'
  if (typeof text !== 'string') return null
  const folded = foldBrief(text)
  return prefixes.some((p) => folded.includes(p)) ? 'gate-brief-ungated' : null
}

/** SendMessage's `to` field resolved to an agent type, or `undefined` when `to` names an
 * agent id but the type cannot be determined (missing context, unreadable/malformed meta.json).
 * `null` means `to` is not an agent id at all (a name or `main`) — no resolution needed. */
function resolveSendMessageType(payload) {
  const to = payload?.tool_input?.to
  if (typeof to !== 'string') return null
  // The SendMessage router trims `to`; case is folded as well.
  const stripped = to
    .trim()
    .toLowerCase()
    .replace(/ \[[0-9a-f]+\]$/, '')
  if (!AGENT_ID_RE.test(stripped)) return null

  const transcriptPath = payload?.transcript_path
  const sessionId = payload?.session_id
  if (typeof transcriptPath !== 'string' || typeof sessionId !== 'string') return undefined

  // A subagent sender's transcript already sits in the session's `subagents/` directory.
  const transcriptDir = path.dirname(transcriptPath)
  const subagentsDir =
    path.basename(transcriptDir) === 'subagents'
      ? transcriptDir
      : path.join(transcriptDir, sessionId, 'subagents')
  const metaPath = path.join(subagentsDir, `agent-${stripped}.meta.json`)
  const meta = readJson(metaPath)
  return typeof meta?.agentType === 'string' ? meta.agentType : undefined
}

/** Validates one SendMessage call. Returns `null` when allowed, or `{ reason }` when it must be
 * blocked: a gated or unresolvable agent id, or a gate brief sent to any other recipient. */
function checkSendMessage(payload) {
  const type = resolveSendMessageType(payload)
  if (type === undefined) return { reason: 'sendmessage-unresolved' }
  const { templates, gated } = type === null ? { templates: readTemplates() } : loadTemplates(type)
  if (gated) return { reason: 'sendmessage-gated' }
  const reason = gateBriefReason(payload?.tool_input?.message, templates)
  return reason ? { reason } : null
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
}

function objectOrUndefined(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? v : undefined
}

function blockLoad(message) {
  process.stderr.write(`BLOCKED: ${message}\n`)
  process.exit(2)
}

let input = ''
let oversizedPayload = false
process.stdin.setEncoding('utf8')
process.stdin.on('error', (err) => {
  process.stderr.write(`[guard-agent-brief] stdin error — allowing: ${err.message}\n`, () =>
    process.exit(0),
  )
})
process.stdin.on('data', (chunk) => {
  input += chunk
  if (input.length > 1_000_000 && !oversizedPayload) {
    oversizedPayload = true
    process.stdin.destroy()
    // Fail closed: a gated brief is under 1KB, so only padding reaches 1MB.
    process.stderr.write('BLOCKED: Agent payload exceeds 1MB\n', () => process.exit(2))
  }
})
process.stdin.on('end', () => {
  if (oversizedPayload) return
  const payload = parsePayload(input)
  if (payload === undefined) {
    process.stderr.write('[guard-agent-brief] unparseable hook payload — allowing\n', () =>
      process.exit(0),
    )
    return
  }

  if (payload?.tool_name === 'SendMessage') {
    const result = checkSendMessage(payload)
    return result ? block('SendMessage', result.reason) : allow()
  }

  const toolInput = payload?.tool_input
  const subagentType = toolInput?.subagent_type
  if (typeof subagentType !== 'string') {
    const reason = gateBriefReason(toolInput?.prompt, readTemplates())
    return reason ? block('Agent', reason) : allow()
  }

  const { templates, agents, gated } = loadTemplates(subagentType)
  if (!gated) {
    const reason = gateBriefReason(toolInput?.prompt, templates)
    return reason ? block(subagentType, reason) : allow()
  }
  const result = checkBrief(toolInput, templates, agents)
  if (result) return block(subagentType, result.reason, result.template)
  return allow()
})
// Check-id: CHK-GATE-02 — Blocks a gate agent brief that is not its template
