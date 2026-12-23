import { randomUUID } from 'node:crypto'

import { route } from 'loopzero/server/define'
import { LoopZeroError } from 'loopzero/server/http'
import { z } from 'zod'

import { videoOrderSchema, type VideoOrder } from '../../../shared/video'
import { videoIdFor } from '../../production/video-id'
import { listVideos, recordOrder } from '../../production/video-list'
import { orderedRequest } from '../../production/video-status'
import { makeVideo } from '../../production/videos'

const idempotencyKeySchema = z.string().trim().min(8).max(200)

const sameOrder = (a: VideoOrder, b: VideoOrder) =>
  a.kind === b.kind &&
  a.productName === b.productName &&
  a.brief === b.brief &&
  a.autopilot === b.autopilot &&
  a.narration === b.narration &&
  a.format === b.format &&
  a.method === b.method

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
      throw new LoopZeroError({
        code: 'BAD_REQUEST',
        message: 'Idempotency-Key must be 8 to 200 characters',
      })
    }
    const videoId = key ? videoIdFor(key.data) : randomUUID()
    const started = key ? await orderedRequest(makeVideo, videoId) : undefined
    if (started && !sameOrder(started, body)) {
      throw new LoopZeroError({
        code: 'CONFLICT',
        message: 'This Idempotency-Key was already used for a different order',
      })
    }
    if (!started) {
      await recordOrder({ ...body, videoId }, new Date())
      ctx.queue.enqueue(
        'make-video',
        { ...body, videoId },
        { idempotencyKey: `make-video:${videoId}` },
      )
    }
    return Response.json({ videoId }, { status: 201 })
  })
  .build()

/** Every video ordered here, the latest first, with where each one is now. */
export const GET = route()
  .policy('public')
  .handler(() => listVideos(makeVideo))
  .build()
