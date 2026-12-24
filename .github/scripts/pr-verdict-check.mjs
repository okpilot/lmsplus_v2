#!/usr/bin/env node

// Checks the CI reviewer's last verdict on the head commit. It fails when there is none, or its
// state is not COMMENTED, CHANGES_REQUESTED or DISMISSED. A COMMENTED verdict also fails when a
// file may be unread: the body says "Not reviewed", or `.pr-head/INDEX.txt` (pr-head-files.mjs) is
// missing, unfinished, or holds a line other than `patch`, `fetched`, `deleted` or `complete`.
//
// Usage: GH_TOKEN=<token> REPO=<owner/repo> PR_NUMBER=<n> HEAD_SHA=<sha> \
//          node .github/scripts/pr-verdict-check.mjs
// Exit:  0 = the verdict passes
//        1 = a problem with the verdict, or the reviews or the index could not be read

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { argv, env, exit } from 'node:process'
import { pathToFileURL } from 'node:url'

const INDEX = join('.pr-head', 'INDEX.txt')
const PER_PAGE = 100
const TIMEOUT_MS = 60_000

// ---------------------------------------------------------------- pure

// "Not reviewed" at the start of a line, after any Markdown markers.
const UNREAD_LINE = /^[\s*_>`-]*not reviewed/i
const READABLE_LINE = /^(patch|fetched|deleted) /

/** The same selection as the step "Supersede older verdicts" in claude-review.yml. */
function isVerdict(review, headSha) {
  return (
    review.user?.login === 'github-actions[bot]' &&
    review.commit_id === headSha &&
    (review.body ?? '').startsWith('<!-- claude-review-verdict -->')
  )
}

function indexProblem(index) {
  if (index === null) return `${INDEX} is missing`
  const lines = index.split('\n').filter(Boolean)
  if (lines.pop() !== 'complete') return `${INDEX} is unfinished: its last line is not "complete"`
  const unread = lines.find((line) => !READABLE_LINE.test(line))
  return unread === undefined ? null : `${INDEX} reports an unread file: ${unread}`
}

/** null when the last verdict on `headSha` may stand; otherwise the reason it may not. */
export function verdictProblem({ reviews, headSha, index }) {
  const verdict = reviews.findLast((review) => isVerdict(review, headSha))
  if (!verdict) return `no verdict review on ${headSha}`
  const { state, body } = verdict
  if (state === 'CHANGES_REQUESTED' || state === 'DISMISSED') return null
  if (state !== 'COMMENTED') return `the verdict has the unexpected state ${state}`
  const unread = body.split(/\r?\n/).find((line) => UNREAD_LINE.test(line))
  if (unread !== undefined) return `the verdict does not block, but says: ${unread}`
  return indexProblem(index)
}

// ---------------------------------------------------------------- I/O

async function listReviews({ repo, pr, token }) {
  const reviews = []
  for (let page = 1; ; page++) {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/pulls/${pr}/reviews?per_page=${PER_PAGE}&page=${page}`,
      {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    )
    if (!res.ok) throw new Error(`pulls/reviews page ${page} failed: ${res.status}`)
    const batch = await res.json()
    reviews.push(...batch)
    if (batch.length < PER_PAGE) return reviews
  }
}

/** null only when the file is missing; any other read error throws. */
async function readIndex() {
  try {
    return await readFile(INDEX, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
}

/** The verdict problem of the PR in the environment, or null. */
export async function main() {
  const { GH_TOKEN: token, REPO: repo, PR_NUMBER: pr, HEAD_SHA: headSha } = env
  const index = await readIndex()
  const reviews = await listReviews({ repo, pr, token })
  return verdictProblem({ reviews, headSha, index })
}

/** Workflow-command data: https://docs.github.com/en/actions/reference/workflow-commands-for-github-actions */
function fail(reason) {
  const data = reason.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')
  console.log(`::error::${data}`)
  exit(1)
}

if (argv[1] && import.meta.url === pathToFileURL(argv[1]).href) {
  main().then(
    (problem) => {
      if (problem) fail(problem)
    },
    (err) => fail(err.message),
  )
}
