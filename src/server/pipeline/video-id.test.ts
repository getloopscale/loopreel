import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { videoIdFor } from './video-id.js'

describe('videoIdFor', () => {
  it('gives the same video id for the same idempotency key', () => {
    expect(videoIdFor('loopgtm:post-42')).toBe(videoIdFor('loopgtm:post-42'))
  })

  it('gives different video ids for different keys', () => {
    expect(videoIdFor('loopgtm:post-42')).not.toBe(videoIdFor('loopgtm:post-43'))
  })

  it('gives an id the video routes accept as a UUID', () => {
    expect(z.uuid().safeParse(videoIdFor('any key')).success).toBe(true)
  })
})
