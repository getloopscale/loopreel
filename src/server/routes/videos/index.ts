import { randomUUID } from 'node:crypto'

import { route } from 'loopzero/server/define'

import { videoOrderSchema } from '../../../shared/video'

/**
 * Orders a video and queues the work; the response does not wait for it. The video id is minted
 * here and is also the id of its workflow run, so the caller can follow and review the video with
 * it right away.
 *
 * Public while LoopReel has no sign-in. LoopZero refuses to bind a non-local address while a write
 * route is public, so this cannot reach a deploy as it is.
 */
export const POST = route()
  .policy('public')
  .body(videoOrderSchema)
  .status(201)
  .handler(({ body, ctx }) => {
    const videoId = randomUUID()
    ctx.queue.enqueue('make-video', { ...body, videoId })
    return { videoId }
  })
  .build()
