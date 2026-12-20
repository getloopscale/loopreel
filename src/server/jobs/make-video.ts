import { defineWorkflowJob } from 'loopzero/server/jobs'

import { videoRequestSchema } from '../../shared/video'
import { markAbandoned } from '../pipeline/abandoned'
import { makeVideo, STAGES_RUN_SECONDS } from '../pipeline/videos'
import { decideOnSuspend } from '../studio/runtime'

/**
 * Makes one video, from the brief to the first gate and, after each review, to the next one. The
 * run id is the video id the route minted, so the route answers with it before the job runs.
 */
export default defineWorkflowJob('make-video', {
  workflow: makeVideo,
  input: videoRequestSchema,
  runId: (input) => input.videoId,
  // One attempt, so a video reported failed has stopped for good and POST /retry cannot race a
  // second attempt still waiting in the queue. Automatic retries come back once the job can tell
  // its last attempt apart (getloopscale/loopzero#142).
  maxAttempts: 1,
  maxRunSeconds: STAGES_RUN_SECONDS,
  onSuspended: decideOnSuspend,
  // A worker that dies mid stage leaves the run listed as running; recording it lets it be retried.
  onFailed: (failure) => markAbandoned(failure),
})
