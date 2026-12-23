import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { route } from 'loopzero/server/define'
import { LoopZeroError } from 'loopzero/server/http'
import { z } from 'zod'

import { videoDirOf } from '../../../../platform/video-files'

/**
 * What a video's files may be named: a file at the top or in the film or carousel folder of one
 * language, nothing else.
 */
export const VIDEO_FILE =
  /^((film|carousel)-(pt-BR|en-US)\/)?[a-z0-9][a-zA-Z0-9.-]{0,120}\.(jpg|png|mp4|mp3|wav|pdf)$/

const TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  mp4: 'video/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  pdf: 'application/pdf',
}

/**
 * One file of a video: a contact sheet still, an object, a voice line, a delivered film or
 * carousel. Only
 * names of the shape the stages write are served, so no path leaves the video's folder.
 *
 * Public while LoopReel has no sign-in, like the routes that order and review a video.
 */
export const GET = route()
  .policy('public')
  .params(
    z.object({
      id: z.uuid(),
      path: z
        .union([z.string(), z.array(z.string())])
        .transform((p) => (Array.isArray(p) ? p.join('/') : p)),
    }),
  )
  .handler(async ({ params }) => {
    const notFound = new LoopZeroError({
      code: 'NOT_FOUND',
      message: `Video ${params.id} has no file ${params.path}`,
    })
    if (!VIDEO_FILE.test(params.path) || params.path.includes('..')) throw notFound
    const bytes = await readFile(join(videoDirOf(params.id), params.path)).catch(
      (error: unknown) => {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') throw notFound
        throw error
      },
    )
    const extension = params.path.slice(params.path.lastIndexOf('.') + 1)
    return new Response(new Uint8Array(bytes), {
      headers: {
        'content-type': TYPES[extension] ?? 'application/octet-stream',
        'cache-control': 'no-cache',
      },
    })
  })
  .build()
