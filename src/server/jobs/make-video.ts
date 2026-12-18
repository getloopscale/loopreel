import { defineWorkflowJob } from 'loopzero/server/jobs'

import { videoRequestSchema } from '../../shared/video'
import { makeVideo } from '../pipeline/videos'
import { decideOnSuspend } from '../studio/runtime'

/**
 * Makes one video, from the brief to the first gate and, after each review, to the next one. The
 * run id is the video id the route minted, so the route answers with it before the job runs.
 */
export default defineWorkflowJob('make-video', {
  workflow: makeVideo,
  input: videoRequestSchema,
  runId: (input) => input.videoId,
  maxAttempts: 3,
  onSuspended: decideOnSuspend,
})
