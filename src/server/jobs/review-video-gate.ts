import { defineWorkflowResumeJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { gateDecisionSchema, type GateDecision } from '../../shared/video'
import { makeVideo } from '../pipeline/videos'
import { decideOnSuspend } from '../studio/runtime'

/**
 * Applies one review to a video waiting at a gate, and runs the work up to the next gate. A
 * redelivered job does not apply the review twice: it resumes only a run still waiting at `stepId`.
 */
export default defineWorkflowResumeJob<GateDecision>('review-video-gate', {
  workflow: makeVideo,
  input: z.object({ runId: z.uuid(), stepId: z.string().min(1), payload: gateDecisionSchema }),
  maxAttempts: 3,
  onSuspended: decideOnSuspend,
})
