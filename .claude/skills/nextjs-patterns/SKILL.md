---
name: nextjs-patterns
description: Next.js App Router patterns for this repo — data fetching, Server Actions, Route Handlers, client boundaries. Load when writing or reviewing apps/web code.
---

# Next.js App Router Patterns — LMS Plus v2

## Data fetching
R1, R4, R6: `.claude/skills/code-style/nextjs.md` §6. R2 and Route Handlers: R-ENTRY-01 to R-ENTRY-03, `.claude/skills/security/entry-rules.md`.

```tsx
// ✅ Server Component (default)
export default async function DashboardPage() {
  const data = await fetchFromDB() // direct DB call, server-side
  return <ClientComponent data={data} />
}
```

## Server Actions
R3, R5: `.claude/skills/code-style/nextjs.md` §6. Database results, errors, redirects in a try block: R-ENTRY-04 to R-ENTRY-06, `.claude/skills/security/entry-rules.md`. Input: R-INPUT-01 to R-INPUT-04, `.claude/skills/security/input-rules.md`. Sign-in check: R-AUTH-04, `.claude/skills/security/sign-in-rules.md`.

```typescript
'use server'
import { createServerSupabaseClient } from '@repo/db/server'
import { z } from 'zod'
import { INVALID_INPUT, SIGN_IN } from '@/app/app/quiz/actions/progress-error-messages' // quiz actions only
import { verifySessionUser } from '@/lib/auth/verify-session-user'

const Schema = z.object({ questionId: z.string().uuid() })

export async function submitAnswer(input: unknown) {
  const parsed = Schema.safeParse(input)
  if (!parsed.success) return { success: false, error: INVALID_INPUT }
  const { questionId } = parsed.data
  const supabase = await createServerSupabaseClient()
  const student = await verifySessionUser(supabase)
  if (!student) return { success: false, error: SIGN_IN }
  // ... mutation logic
}
```

## use client boundary
Push `'use client'` as deep as possible. Default to Server Components.

## Screens
Messages, save state, errors and empty areas: R-UF-01 to R-UF-12, `.claude/skills/user-feedback/SKILL.md`. Shared parts, tokens, accessibility, small screens and words: R-UI-01 to R-UI-07, `.claude/skills/ui-ux/SKILL.md`.

## Client state
No client state library (redux, @reduxjs/toolkit, zustand, jotai, mobx, recoil, valtio).

## Proxy
`apps/web/proxy.ts` — the Next.js 16 `proxy` file convention (`middleware` is deprecated and renamed); refreshes the session and guards the routes in its `matcher`. What it may decide: R-AUTH-01, `.claude/skills/security/sign-in-rules.md`.
