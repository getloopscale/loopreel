import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { gateDecisionSchema } from '../../../../shared/video'
import { reviewStepId } from '../../../pipeline/make-video'
import { videoStatus } from '../../../pipeline/video-status'
import { makeVideo } from '../../../pipeline/videos'
import { gateRequestFor } from '../../../studio/decide-gate'
import { enqueueReviewOn, studioRuntimeOn } from '../../../studio/runtime'
import { studioStore } from '../../../studio/store'

const conflict = (message: string) =>
  Response.json({ error: { code: 'CONFLICT', message } }, { status: 409 })

/**
 * Reviews the gate a video waits at: approve, reject, or send the stage back with notes. The review
 * is applied by a job, so the answer is 202 and the next stages run in the worker. Two clicks on the
 * same review queue it once.
 *
 * A review that waits for the owner is answered through the studio team, which records who decided.
 * The owner may also step in while the creative director has the gate: the first decision to reach
 * the gate is the one applied.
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
    const request = await gateRequestFor(studioStore, params.id, stepId)
    if (request && !request.decision) {
      // No sign-in yet, so the owner is recorded as whoever called the API.
      await studioRuntimeOn(ctx.queue).answer(request.id, { outcome: body, by: 'api' })
    } else {
      enqueueReviewOn(ctx.queue)({ runId: params.id, stepId, payload: body })
    }
    return Response.json({ gate: status.gate, round: status.round }, { status: 202 })
  })
  .build()
