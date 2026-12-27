import { z } from 'zod'
import { DiagramMappingSchema } from './diagram-mapping-schema'
import { isUniquePermutation, MAX_ORDER_ITEMS, MIN_ORDER_ITEMS } from './ordering-validation'

const MAX_DIALOG_BLANKS = 50

/** Visit time in ms, bounded by the 24 h cap the progress RPCs enforce (`invalid_time_spent`). */
export const TimeSpentMs = z.number().int().min(0).max(86_400_000)

const ProgressMetaShape = {
  deviceId: z.uuid().optional(),
  timeSpentMs: TimeSpentMs.optional(),
}

// Answer-field schemas shared with quiz-progress-schema.ts, so a saved answer is never
// validated more loosely than a checked one.
export const ResponseTextField = z.string().trim().min(1).max(500)

export const BlankAnswersField = z
  .array(
    z.object({
      index: z.number().int().min(0).max(9999),
      text: z.string().trim().min(1).max(200),
    }),
  )
  .min(1)
  .max(MAX_DIALOG_BLANKS)
  .superRefine((answers, ctx) => {
    const seen = new Set<number>()
    for (const [position, a] of answers.entries()) {
      if (seen.has(a.index)) {
        ctx.addIssue({
          code: 'custom',
          path: [position, 'index'],
          message: 'Duplicate blank index',
        })
      }
      seen.add(a.index)
    }
  })

export const OrderField = z
  .array(z.string().trim().min(1).max(200))
  .min(MIN_ORDER_ITEMS)
  .max(MAX_ORDER_ITEMS)
  .refine(isUniquePermutation, 'Ordering ids must be unique')

// `.strict()` rejects a mixed payload ({responseText, blankAnswers}) instead of
// letting z.union strip the extra key and grade it as short_answer.
const ShortAnswerInput = z
  .object({
    questionId: z.uuid(),
    sessionId: z.uuid(),
    responseText: ResponseTextField,
    ...ProgressMetaShape,
  })
  .strict()

const DialogFillInput = z
  .object({
    questionId: z.uuid(),
    sessionId: z.uuid(),
    blankAnswers: BlankAnswersField,
    ...ProgressMetaShape,
  })
  .strict()

const OrderingInput = z
  .object({
    questionId: z.uuid(),
    sessionId: z.uuid(),
    order: OrderField,
    ...ProgressMetaShape,
  })
  .strict()

const DiagramInput = z
  .object({
    questionId: z.uuid(),
    sessionId: z.uuid(),
    mapping: DiagramMappingSchema,
    ...ProgressMetaShape,
  })
  .strict()

export type ShortAnswerCheckInput = z.infer<typeof ShortAnswerInput>
export type DialogFillCheckInput = z.infer<typeof DialogFillInput>
export type OrderingCheckInput = z.infer<typeof OrderingInput>
export type DiagramCheckInput = z.infer<typeof DiagramInput>

export const CheckNonMcAnswerSchema = z.union([
  ShortAnswerInput,
  DialogFillInput,
  OrderingInput,
  DiagramInput,
])
