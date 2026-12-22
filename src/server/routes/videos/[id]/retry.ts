import { route } from 'loopzero/server/define'
import { LoopZeroError } from 'loopzero/server/http'
import { z } from 'zod'

import { abandonedOf } from '../../../production/abandoned'
import { recordedOrder } from '../../../production/video-list'
import { orderedRequest, videoStatus } from '../../../production/video-status'
import { makeVideo } from '../../../production/videos'

/**
 * Tries a failed video again, from the last step that finished: nothing done before the failure is
 * redone, and every review already given stands. Answers 409 for a video that has not failed.
 * Several clicks on the same failure queue one try.
 *
 * Public while LoopReel has no sign-in, like the route that orders a video.
 */
export const POST = route()
  .policy('public')
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params, ctx }) => {
    const status = await videoStatus(makeVideo, params.id)
    if (status.status !== 'failed') {
      throw new LoopZeroError({
        code: 'CONFLICT',
        message: `Video ${params.id} is ${status.status}; only a failed video can be tried again`,
      })
    }
    const request = (await orderedRequest(makeVideo, params.id)) ?? (await recordedOrder(params.id))
    const run = (await makeVideo.listRuns()).find((listed) => listed.runId === params.id)
    const abandoned = await abandonedOf(params.id)
    // A video whose first job died before its run started has no run, only its order.
    if (!request || (!run && !abandoned)) {
      throw new LoopZeroError({
        code: 'CONFLICT',
        message: `Video ${params.id} has no stored run to try again`,
      })
    }
    ctx.queue.enqueue('make-video', request, {
      idempotencyKey: `make-video:${params.id}:retry:${run?.updatedAt ?? 0}:${abandoned?.at ?? 0}`,
    })
    return Response.json({ videoId: params.id, afterStep: status.afterStep }, { status: 202 })
  })
  .build()
