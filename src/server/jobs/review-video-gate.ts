import { defineWorkflowResumeJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { gateDecisionSchema, type GateDecision } from '../../shared/video'
import { markAbandoned } from '../production/abandoned'
import { makeVideo, STAGES_RUN_SECONDS } from '../production/videos'
import { decideOnSuspend } from '../production/runtime'

/**
 * Applies one review to a video waiting at a gate, and runs the work up to the next gate. A
 * redelivered job does not apply the review twice: it resumes only a run still waiting at `stepId`.
 */
export default defineWorkflowResumeJob<GateDecision>('review-video-gate', {
  workflow: makeVideo,
  input: z.object({ runId: z.uuid(), stepId: z.string().min(1), payload: gateDecisionSchema }),
  // One attempt, so a video reported failed has stopped for good and POST /retry cannot race a
  // second attempt still waiting in the queue. Automatic retries come back once the job can tell
  // its last attempt apart (getloopscale/loopzero#142).
  maxAttempts: 1,
  maxRunSeconds: STAGES_RUN_SECONDS,
  onSuspended: decideOnSuspend,
  // A worker that dies mid stage leaves the run listed as running; recording it lets it be retried.
  onFailed: (failure) => markAbandoned(failure),
})
