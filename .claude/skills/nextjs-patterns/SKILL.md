---
name: nextjs-patterns
description: Next.js App Router patterns for this repo — data fetching, Server Actions, Route Handlers, client boundaries. Load when writing or reviewing apps/web code.
---

# Next.js App Router Patterns — LMS Plus v2

## Data fetching
R1: server-initiated reads happen in Server Components.
R2: client-initiated reads (after render, interaction, focus, polling) go through a GET Route Handler per `docs/security.md` § Route Handler reads; never a Server Action. Existing Server Action reads migrate when next reworked; editing one does not require migrating it.
R4: no `useEffect` data fetching; effects are for hydration guards and external-system sync.
R6: before adding a cache, TTL, timeout, retry or module-level store, cite in the PR body the Next/React/Supabase doc page that lacks the behaviour.

```tsx
// ✅ Server Component (default)
export default async function DashboardPage() {
  const data = await fetchFromDB() // direct DB call, server-side
  return <ClientComponent data={data} />
}
```

## Server Actions
R3: mutations are Server Actions only.
R5: NEVER create a Route Handler that mutates (exceptions: `apps/web/app/auth/**` handlers and webhooks, and `GET /api/internal-exam/entry-status` (only write: the `private.close_expired_sittings` call its RPC makes; docs/security.md § Route Handler reads item 1)).

```typescript
'use server'
import { createServerSupabaseClient } from '@repo/db/server'
import { z } from 'zod'
import { verifySessionUser } from '@/lib/auth/verify-session-user'

const Schema = z.object({ questionId: z.string().uuid() })

export async function submitAnswer(input: unknown) {
  const parsed = Schema.safeParse(input)
  if (!parsed.success) return { success: false, error: 'Invalid input' }
  const { questionId } = parsed.data
  const supabase = await createServerSupabaseClient()
  const student = await verifySessionUser(supabase)
  if (!student) return { success: false, error: 'Not authenticated' }
  // ... mutation logic
}
```

## use client boundary
Push `'use client'` as deep as possible. Default to Server Components.

## Client state
No client state library (redux, @reduxjs/toolkit, zustand, jotai, mobx, recoil, valtio).

## Proxy
`apps/web/proxy.ts` — the Next.js 16 `proxy` file convention (`middleware` is deprecated and renamed); refreshes the session and guards the routes in its `matcher`.
