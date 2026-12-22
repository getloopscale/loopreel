import { describe, expect, it } from 'vitest'

import { VIDEO_LANGUAGES } from '../../shared/video'
import type { VideoState } from './make-video'
import { materialOf } from './review-material'
import { sampleAuthored } from './sample-stages'

const videoId = '0b6c1f5e-8a1d-4c3e-9f3a-2d7b9e1c4a55'

describe('the review material of an authored film', () => {
  it('shows the stills of each beat as the storyboard of each language', () => {
    const state: VideoState = {
      request: {
        videoId,
        kind: 'launch',
        productName: 'Acme Queue',
        brief: 'Launch it.',
        autopilot: true,
        method: 'author',
      },
      decisions: [],
      authored: {
        ...sampleAuthored,
        stills: VIDEO_LANGUAGES.map((language) => ({
          language,
          beat: 1,
          at: 12.5,
          file: `film-${language}/still-2.jpg`,
        })),
      },
    }

    const storyboard = materialOf(state).storyboard

    expect(storyboard?.films.map((f) => f.language)).toEqual(['pt-BR', 'en-US'])
    expect(storyboard?.films[0]?.duration).toBe(20)
    expect(storyboard?.films[0]?.stills).toEqual([
      {
        chapter: 1,
        title: 'The turn: the queue on one screen.',
        at: 12.5,
        file: 'film-pt-BR/still-2.jpg',
        product: true,
        url: `/api/videos/${videoId}/files/film-pt-BR/still-2.jpg`,
      },
    ])
  })
})
