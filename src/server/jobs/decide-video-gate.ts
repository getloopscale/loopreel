import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { makeVideo } from '../pipeline/videos'
import { decideVideoGate } from '../studio/decide-gate'
import { enqueueReviewOn, studioRuntimeOn } from '../studio/runtime'
import { studioStore } from '../studio/store'

/**
 * Decides the gate a video stopped at: the creative director answers under the autopilot, and the
 * owner's review is left waiting otherwise. Queued by `make-video` and `review-video-gate` each time
 * the run stops at a gate.
 */
export default defineJob('decide-video-gate', {
  input: z.object({ videoId: z.uuid(), stepId: z.string().min(1) }),
  maxAttempts: 3,
  maxRunSeconds: 300,
  handler: async ({ input, queue }) => {
    await decideVideoGate(input, {
      runtime: studioRuntimeOn(queue),
      store: studioStore,
      workflow: makeVideo,
      enqueueReview: enqueueReviewOn(queue),
    })
  },
})
