import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { memorySettings, rememberReview } from '../memory/bot-memory'
import { GATE_AUTHORS } from '../studio/team/team'
import { APPROVAL_GATES } from '../../shared/video'

export const ownerReviewInput = z.object({
  videoId: z.uuid(),
  gate: z.enum(APPROVAL_GATES),
  round: z.number().int().min(1),
  decision: z.enum(['approve', 'revise', 'reject']),
  notes: z.string().trim().min(1).max(2000),
})

/**
 * Keeps an owner's review in the memory of each bot whose work the gate judged. Queued by the
 * review route when the review carries notes, so the answer never waits on LoopMem's extraction.
 */
export default defineJob('remember-owner-review', {
  input: ownerReviewInput,
  maxAttempts: 3,
  maxRunSeconds: 120,
  handler: async ({ input }) => {
    const settings = memorySettings()
    if (!settings) return
    for (const handle of GATE_AUTHORS[input.gate])
      await rememberReview(settings, { ...input, handle })
  },
})
