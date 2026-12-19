---
name: nextjs-patterns
description: Next.js App Router patterns for this repo — data fetching, Server Actions, Route Handlers, client boundaries. Load when writing or reviewing apps/web code.
---

# Next.js App Router Patterns — LMS Plus v2

## Data fetching
R1, R2, R4, R6: `.claude/skills/code-style/nextjs.md` §6.

```tsx
// ✅ Server Component (default)
export default async function DashboardPage() {
  const data = await fetchFromDB() // direct DB call, server-side
  return <ClientComponent data={data} />
}
```

## Server Actions
R3, R5: `.claude/skills/code-style/nextjs.md` §6.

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
