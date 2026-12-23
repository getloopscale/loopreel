import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { videoStatus } from '../../production/video-status'
import { makeVideo } from '../../production/videos'

/** Where a video is: not started, working, waiting for a review at a gate, approved or rejected. */
export const GET = route()
  .policy('public')
  .params(z.object({ id: z.uuid() }))
  .handler(({ params }) => videoStatus(makeVideo, params.id))
  .build()
