import { route } from 'loopzero/server/define'
import { LoopZeroError } from 'loopzero/server/http'
import { z } from 'zod'

import { gateDecisionSchema } from '../../../../shared/video'
import { reviewStepId } from '../../../production/workflow'
import { videoStatus } from '../../../production/video-status'
import { makeVideo } from '../../../production/videos'
import { memorySettings } from '../../../memory/bot-memory'
import { reviewByOwner } from '../../../studio/director/decide-gate'
import { studioRuntimeOn } from '../../../production/runtime'
import { studioStore } from '../../../production/store'

const conflict = (message: string) => new LoopZeroError({ code: 'CONFLICT', message })

/**
 * Reviews the gate a video waits at: approve, reject, or send the stage back with notes. The review
 * is applied by a job, so the answer is 202 and the next stages run in the worker. Two clicks on the
 * same review queue it once.
 *
 * The review is recorded in the studio team as the owner's. It is refused with 409 when the gate was
 * already decided, by the creative director or by an earlier review, so a 202 always means this is
 * the review the video goes on with.
 *
 * Notes the review carries are kept in the memory of the bots whose work it judged, when LoopMem
 * is configured.
 *
 * Public while LoopReel has no sign-in, like the route that orders a video.
 */
export const POST = route()
  .policy('public')
  .params(z.object({ id: z.uuid() }))
  .body(gateDecisionSchema)
  .handler(async ({ params, body, ctx }) => {
    const status = await videoStatus(makeVideo, params.id)
    if (status.status !== 'waiting') {
      throw conflict(`Video ${params.id} is ${status.status}, not waiting at a gate`)
    }
    if (status.ownerOnly && body.decision === 'revise') {
      throw conflict(`${status.gate} used every revision; approve or reject it`)
    }
    const stepId = reviewStepId(status.gate, status.round)
    // No sign-in yet, so the owner is recorded as whoever called the API.
    const result = await reviewByOwner(
      { videoId: params.id, stepId, decision: body, by: 'api' },
      { runtime: studioRuntimeOn(ctx.queue), store: studioStore },
    )
    if (result.status === 'already_decided') {
      throw conflict(`${status.gate} round ${status.round} was already decided by ${result.by}`)
    }
    if (body.notes && memorySettings()) {
      const review = {
        videoId: params.id,
        gate: status.gate,
        round: status.round,
        decision: body.decision,
        notes: body.notes,
      }
      await ctx.queue.enqueue('remember-owner-review', review, {
        idempotencyKey: `${params.id}:${stepId}:memory`,
      })
    }
    return Response.json({ gate: status.gate, round: status.round }, { status: 202 })
  })
  .build()
