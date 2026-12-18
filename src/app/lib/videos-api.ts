import { client } from '@loopzero/client'
import { z } from 'zod'

import type { GateDecision, VideoOrder } from '../../shared/video'

const orderedSchema = z.object({ videoId: z.uuid() })

/** The video API as the screens call it, through the client LoopZero types from the routes. */
export const videosApi = {
  list: () => client.videos.get(),
  order: async (body: VideoOrder) =>
    orderedSchema.parse(await client.videos.post({ method: 'POST', body })).videoId,
  status: (id: string) => client.videos.id.get({ params: { id } }),
  material: (id: string) => client.videos.id.material.get({ params: { id } }),
  review: (id: string, decision: GateDecision) =>
    client.videos.id.reviews.post({ params: { id }, method: 'POST', body: decision }),
  retry: (id: string) => client.videos.id.retry.post({ params: { id }, method: 'POST' }),
}

export type VideoMaterial = Awaited<ReturnType<typeof videosApi.material>>
