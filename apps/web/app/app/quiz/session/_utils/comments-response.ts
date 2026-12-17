import { z } from 'zod'

export const CommentsResponseSchema = z.object({
  comments: z.array(
    z.object({
      id: z.string(),
      question_id: z.string(),
      user_id: z.string(),
      body: z.string(),
      created_at: z.string(),
      users: z.object({ full_name: z.string().nullable(), role: z.string() }).nullable(),
    }),
  ),
})

export type QuestionComment = z.infer<typeof CommentsResponseSchema>['comments'][number]
