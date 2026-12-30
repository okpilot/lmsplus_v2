import { z } from 'zod'

/** Body of a 200 from `GET /api/internal-exam/session-status`. */
export const sessionStatusSchema = z.object({
  extraSeconds: z.number().int().nonnegative(),
  ended: z.boolean(),
  /** The time of the server; missing when the address is older than the page (a release). */
  now: z.number().optional(),
})
