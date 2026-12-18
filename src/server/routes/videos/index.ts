import { randomUUID } from 'node:crypto'

import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { videoOrderSchema, type VideoOrder } from '../../../shared/video'
import { videoIdFor } from '../../pipeline/video-id'
import { orderedRequest } from '../../pipeline/video-status'
import { makeVideo } from '../../pipeline/videos'

const idempotencyKeySchema = z.string().trim().min(8).max(200)

const sameOrder = (a: VideoOrder, b: VideoOrder) =>
  a.kind === b.kind &&
  a.productName === b.productName &&
  a.brief === b.brief &&
  a.autopilot === b.autopilot

/**
 * Orders a video and queues the work; the response does not wait for it. The video id is minted
 * here and is also the id of its workflow run, so the caller can follow and review the video with
 * it right away.
 *
 * A caller that may retry (another service, a bot) sends an `Idempotency-Key` header. The same key
 * then names the same video: a retry gets its id back and no second video is made. The same key
 * with a different order is refused once its video has started. Before that, the queue keeps only
 * the first order for the key.
 *
 * Public while LoopReel has no sign-in. LoopZero refuses to bind a non-local address while a write
 * route is public, so this cannot reach a deploy as it is.
 */
export const POST = route()
  .policy('public')
  .body(videoOrderSchema)
  .handler(async ({ body, request, ctx }) => {
    const header = request.headers.get('idempotency-key')
    const key = header === null ? undefined : idempotencyKeySchema.safeParse(header)
    if (key && !key.success) {
      return Response.json(
        {
          error: {
            code: 'BAD_REQUEST',
            message: 'Idempotency-Key must be 8 to 200 characters',
          },
        },
        { status: 400 },
      )
    }
    const videoId = key ? videoIdFor(key.data) : randomUUID()
    const started = key ? await orderedRequest(makeVideo, videoId) : undefined
    if (started && !sameOrder(started, body)) {
      return Response.json(
        {
          error: {
            code: 'CONFLICT',
            message: 'This Idempotency-Key was already used for a different order',
          },
        },
        { status: 409 },
      )
    }
    if (!started) {
      ctx.queue.enqueue(
        'make-video',
        { ...body, videoId },
        { idempotencyKey: `make-video:${videoId}` },
      )
    }
    return Response.json({ videoId }, { status: 201 })
  })
  .build()
