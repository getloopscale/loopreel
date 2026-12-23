import { route } from 'loopzero/server/define'
import { LoopZeroError } from 'loopzero/server/http'
import { z } from 'zod'

import { reviewMaterial } from '../../../production/review-material'
import { makeVideo } from '../../../production/videos'

/**
 * What a reviewer judges, from the brief to the delivered films: the brief, the script, the art
 * direction with its objects, the contact sheet of each language and the films with a frame per
 * chapter. Pictures and films come as URLs of `/api/videos/:id/files/...`.
 *
 * Public while LoopReel has no sign-in, like the routes that order and review a video.
 */
export const GET = route()
  .policy('public')
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params }) => {
    const material = await reviewMaterial(makeVideo, params.id)
    if (!material)
      throw new LoopZeroError({ code: 'NOT_FOUND', message: `No video ${params.id} has started` })
    return material
  })
  .build()
