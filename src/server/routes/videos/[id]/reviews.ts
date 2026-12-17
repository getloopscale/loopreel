import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { gateDecisionSchema } from '../../../../shared/video'
import { reviewStepId } from '../../../pipeline/make-video'
import { videoStatus } from '../../../pipeline/video-status'
import { makeVideo } from '../../../pipeline/videos'

const conflict = (message: string) =>
  Response.json({ error: { code: 'CONFLICT', message } }, { status: 409 })

/**
 * Reviews the gate a video waits at: approve, reject, or send the stage back with notes. The review
 * is applied by a job, so the answer is 202 and the next stages run in the worker. Two clicks on the
 * same review queue it once.
 *
 * Public while LoopReel has no sign-in, like the route that orders a video.
 */
export const POST = route()
  .policy('public')
  .params(z.object({ id: z.uuid() }))
  .body(gateDecisionSchema)
  .handler(async ({ params, body, ctx }) => {
    // A 409 is answered with Response.json: a thrown LoopZeroError reaches the client as a 500,
    // because loopzero 0.10 ships two copies of the class (getloopscale/loopzero#140).
    const status = await videoStatus(makeVideo, params.id)
    if (status.status !== 'waiting') {
      return conflict(`Video ${params.id} is ${status.status}, not waiting at a gate`)
    }
    if (status.ownerOnly && body.decision === 'revise') {
      return conflict(`${status.gate} used every revision; approve or reject it`)
    }
    const stepId = reviewStepId(status.gate, status.round)
    ctx.queue.enqueue(
      'review-video-gate',
      { runId: params.id, stepId, payload: body },
      { idempotencyKey: `${params.id}:${stepId}` },
    )
    return Response.json({ gate: status.gate, round: status.round }, { status: 202 })
  })
  .build()
