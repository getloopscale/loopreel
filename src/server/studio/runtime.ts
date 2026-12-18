import type { QueueClient } from 'loopzero/server/jobs'

import { makeVideo } from '../pipeline/videos'
import { askStudioBot } from './ask'
import { createStudioRuntime, type EnqueueReview, type StudioRuntime } from './decide-gate'
import { studioStore } from './store'

/** Queues a review once per gate stop, whoever sends it: the director, the owner or a retry. */
export const enqueueReviewOn =
  (queue: QueueClient): EnqueueReview =>
  (review) =>
    queue.enqueue('review-video-gate', review, {
      idempotencyKey: `${review.runId}:${review.stepId}`,
    })

/** The studio runtime of this app, resuming videos through `queue`. */
export function studioRuntimeOn(queue: QueueClient): StudioRuntime {
  return createStudioRuntime({
    store: studioStore,
    ask: askStudioBot,
    workflow: makeVideo,
    enqueueReview: enqueueReviewOn(queue),
  })
}

/** When a video stops at a gate, queue the job that decides it. */
export const decideOnSuspend = (
  { runId, stepId }: { runId: string; stepId: string },
  ctx: { queue: QueueClient },
) =>
  ctx.queue.enqueue(
    'decide-video-gate',
    { videoId: runId, stepId },
    { idempotencyKey: `decide:${runId}:${stepId}` },
  )
