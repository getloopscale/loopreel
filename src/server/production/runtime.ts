import type { QueueClient } from 'loopzero/server/jobs'
import type { Workflow } from 'loopzero-sdk/workflow'

import { makeVideo } from './videos'
import { askStudioBot } from '../studio/team/ask'
import {
  createStudioRuntime,
  type EnqueueReview,
  type StudioRuntime,
} from '../studio/director/decide-gate'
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
  ctx: { queue: Pick<QueueClient, 'enqueue'> },
) =>
  ctx.queue.enqueue(
    'decide-video-gate',
    { videoId: runId, stepId },
    { idempotencyKey: `decide:${runId}:${stepId}` },
  )

/**
 * Queues the decision of every video stopped at a gate. A queue that lost its jobs (a restart of
 * the in-memory queue, a crash between a stop and its enqueue) would leave such a video waiting
 * for a director that was never asked. The job's key makes a decision already queued a no-op, and
 * a gate the owner reviews stays waiting for the owner.
 */
export async function resumeWaitingVideos(
  workflow: Pick<Workflow, 'listRuns'>,
  queue: Pick<QueueClient, 'enqueue'>,
): Promise<number> {
  const waiting = (await workflow.listRuns()).filter((run) => run.status === 'suspended')
  for (const run of waiting)
    await decideOnSuspend({ runId: run.runId, stepId: run.currentStepId }, { queue })
  return waiting.length
}
