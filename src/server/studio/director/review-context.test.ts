import { describe, expect, it } from 'vitest'

import { reviewContext } from './review-context'

const timeline = {
  duration: 10,
  takes: [{ start: 0.4, end: 4, text: 'Release day', speed: 1, gainDb: 0 }],
}

const video = (narration: 'voice' | 'none') => ({
  request: { kind: 'launch' as const, narration },
  narrations: [{ language: 'en-US', lines: [{ text: 'Release day', seconds: 4 }] }],
  animatic: { ratio: '16:9', films: [{ language: 'en-US', timeline }] },
})

describe('reviewContext', () => {
  it('shows the director no takes or narration lines for a film told in words on screen', () => {
    const context = reviewContext(video('none'))

    expect(context).toEqual({
      request: { kind: 'launch', narration: 'none' },
      animatic: { ratio: '16:9', films: [{ language: 'en-US', timeline: { duration: 10 } }] },
    })
  })

  it('shows the director the takes and narration lines of a narrated film', () => {
    expect(reviewContext(video('voice'))).toEqual(video('voice'))
  })
})
