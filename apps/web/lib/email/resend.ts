import { createHash } from 'node:crypto'
import { Resend } from 'resend'

type SendEmailArgs = {
  to: string
  subject: string
  html: string
  text: string
}

type SendEmailResult = { ok: boolean; error?: string }

/**
 * Sends one email with Resend. Without RESEND_API_KEY it logs the intent and returns ok, so a flow
 * works in development and tests. In production a missing key returns ok:false, so the caller shows
 * an error and not a false success. With a key, EMAIL_FROM is required.
 */
export async function sendEmail({
  to,
  subject,
  html,
  text,
}: SendEmailArgs): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    if (process.env.NODE_ENV === 'production') {
      console.error('[sendEmail] RESEND_API_KEY is not set — cannot send email')
      return { ok: false, error: 'send_failed' }
    }
    // Redact the recipient — don't leak student PII into shared dev/test logs.
    // String ops (not regex) to avoid a needless ReDoS hotspot on the `to` input.
    const at = to.indexOf('@')
    const redactedTo = at > 0 ? `${to.slice(0, 1)}***${to.slice(at)}` : '***'
    console.log('[email] (dev, no RESEND_API_KEY) would send:', { to: redactedTo, subject })
    return { ok: true }
  }

  const from = process.env.EMAIL_FROM
  if (!from) {
    console.warn('[sendEmail] EMAIL_FROM not configured')
    return { ok: false, error: 'EMAIL_FROM not configured' }
  }

  try {
    const resend = new Resend(apiKey)
    const result = await resend.emails.send({ from, to, subject, html, text })
    if (result.error) {
      // Log the raw third-party detail server-side, but never let it flow through
      // the exported SendEmailResult.error type — return a generic string.
      console.error('[sendEmail] Resend error:', result.error.message)
      return { ok: false, error: 'send_failed' }
    }
    return { ok: true }
  } catch (e) {
    // The SDK can throw (network failure, unexpected validation) rather than
    // returning { error } — keep sendEmail self-defending so callers never see a throw.
    console.error('[sendEmail] Unexpected error:', e instanceof Error ? e.message : String(e))
    return { ok: false, error: 'send_failed' }
  }
}

/**
 * Whether `sendEmail` will pass its config checks — mirrors them. Outside
 * production with no RESEND_API_KEY this is true and `sendEmail` only logs
 * (the local-dev fallback above). Callers that change state before sending
 * (e.g. replacing a password) check this first.
 */
export function isEmailConfigured(): boolean {
  if (!process.env.RESEND_API_KEY) return process.env.NODE_ENV !== 'production'
  return Boolean(process.env.EMAIL_FROM)
}

type EmailMessage = SendEmailArgs
type BatchFailure = { index: number; error: string }
type BatchResult = { sent: number[]; failed: BatchFailure[] }

const BATCH_SIZE = 100
const MAX_RETRIES = 2
const MAX_WAIT_MS = 10_000
const DEFAULT_WAIT_MS = 1_000

/** `retry-after` seconds from a Resend response (header name case-insensitive), clamped. */
function retryWaitMs(headers: Record<string, string> | null): number {
  const key = Object.keys(headers ?? {}).find((k) => k.toLowerCase() === 'retry-after')
  const seconds = key ? Number(headers?.[key]) : Number.NaN
  const ms = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : DEFAULT_WAIT_MS
  return Math.min(ms, MAX_WAIT_MS)
}

const all = (from: number, n: number) => Array.from({ length: n }, (_, i) => from + i)
const failAll = (from: number, n: number): BatchResult => ({
  sent: [],
  failed: all(from, n).map((index) => ({ index, error: 'send_failed' })),
})

type Chunk = {
  from: string
  messages: readonly EmailMessage[]
  offset: number
  ids?: readonly string[]
}

/** Errors after which a chunk with an idempotency key is sent again: the outcome is unknown, or another run sends it now. */
const KEYED_RETRY_ERRORS: readonly string[] = [
  'concurrent_idempotent_requests',
  'application_error',
  'internal_server_error',
  'service_unavailable',
]

const chunkKey = (ids: readonly string[], payload: readonly unknown[]) =>
  `batch/${createHash('sha256')
    .update(JSON.stringify([ids, payload]))
    .digest('hex')}`

type Payload = (EmailMessage & { from: string })[]

/**
 * Posts one chunk; returns the per-message errors, or null when the chunk failed.
 * Retries a 429, and with `ids` also `KEYED_RETRY_ERRORS` and a throw (the SDK does not retry).
 */
async function postChunk(resend: Resend, payload: Payload, ids: Chunk['ids']) {
  const keyed = ids && { idempotencyKey: chunkKey(ids, payload) }
  for (let attempt = 0; ; attempt++) {
    let headers: Record<string, string> | null = null
    try {
      const res = await resend.batch.send(payload, { batchValidation: 'permissive', ...keyed })
      if (!res.error) return res.data.errors ?? []
      console.error('[sendEmailBatch] Resend error:', res.error.message)
      const { name } = res.error
      if (name !== 'rate_limit_exceeded' && !(keyed && KEYED_RETRY_ERRORS.includes(name)))
        return null
      headers = res.headers
    } catch (e) {
      console.error(
        '[sendEmailBatch] Unexpected error:',
        e instanceof Error ? e.message : String(e),
      )
      if (!keyed) return null
    }
    if (attempt >= MAX_RETRIES) return null
    const waitMs = retryWaitMs(headers)
    await new Promise((r) => setTimeout(r, waitMs))
  }
}

async function sendChunk(
  resend: Resend,
  { from, messages, offset, ids }: Readonly<Chunk>,
): Promise<BatchResult> {
  const payload = messages.map((m) => ({ from, ...m }))
  const errors = await postChunk(resend, payload, ids)
  if (!errors) return failAll(offset, messages.length)
  const bad = new Map(errors.map((e) => [e.index, e.message]))
  for (const [i, message] of bad)
    console.error('[sendEmailBatch] message failed', offset + i, message)
  const rows = all(0, messages.length)
  return {
    sent: rows.filter((i) => !bad.has(i)).map((i) => offset + i),
    failed: [...bad.keys()].map((i) => ({ index: offset + i, error: 'send_failed' })),
  }
}

type BatchOptions = {
  /** One per message: what the mail is about. Same ids and content within 24 hours: no second mail. */
  ids?: readonly string[]
  /** Called with positions in `messages` after each chunk with a sent mail, before the next chunk. */
  onChunkSent?: (sent: number[]) => Promise<void>
}

async function reportSent(sent: number[], onChunkSent: BatchOptions['onChunkSent']) {
  if (!onChunkSent || sent.length === 0) return
  try {
    await onChunkSent(sent)
  } catch (e) {
    console.error(
      '[sendEmailBatch] onChunkSent failed:',
      e instanceof Error ? e.message : String(e),
    )
  }
}

async function sendChunks(
  resend: Resend,
  { from, messages, ids }: Readonly<Omit<Chunk, 'offset'>>,
  onChunkSent: BatchOptions['onChunkSent'],
): Promise<BatchResult> {
  const result: BatchResult = { sent: [], failed: [] }
  for (let offset = 0; offset < messages.length; offset += BATCH_SIZE) {
    const end = offset + BATCH_SIZE
    const r = await sendChunk(resend, {
      from,
      messages: messages.slice(offset, end),
      offset,
      ids: ids?.slice(offset, end),
    })
    result.sent.push(...r.sent)
    result.failed.push(...r.failed)
    await reportSent(r.sent, onChunkSent)
  }
  return result
}

/**
 * Sends up to any number of emails via Resend batch (100 per request, permissive validation).
 * Same no-key / no-EMAIL_FROM behaviour as `sendEmail`.
 * Indexes in the result are positions in `messages`.
 */
export async function sendEmailBatch(
  messages: readonly EmailMessage[],
  { ids, onChunkSent }: BatchOptions = {},
): Promise<BatchResult> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    if (process.env.NODE_ENV === 'production') {
      console.error('[sendEmailBatch] RESEND_API_KEY is not set — cannot send email')
      return failAll(0, messages.length)
    }
    console.log('[email] (dev, no RESEND_API_KEY) would send batch:', { count: messages.length })
    const sent = all(0, messages.length)
    await reportSent(sent, onChunkSent)
    return { sent, failed: [] }
  }
  const from = process.env.EMAIL_FROM
  if (!from) {
    console.warn('[sendEmailBatch] EMAIL_FROM not configured')
    return failAll(0, messages.length)
  }
  return sendChunks(new Resend(apiKey), { from, messages, ids }, onChunkSent)
}
