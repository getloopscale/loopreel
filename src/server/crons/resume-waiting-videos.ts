import { defineCron } from 'loopzero/server/cron'

import { makeVideo } from '../pipeline/videos'
import { resumeWaitingVideos } from '../studio/runtime'

/** Every five minutes, a video stopped at a gate gets its decision queued if it was lost. */
export default defineCron('resume-waiting-videos', {
  schedule: '*/5 * * * *',
  handler: ({ queue }) => resumeWaitingVideos(makeVideo, queue),
})
