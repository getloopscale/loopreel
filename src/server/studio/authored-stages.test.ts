import { randomUUID } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import type { VideoState } from '../pipeline/make-video'
import { sampleBrief, sampleScript } from '../pipeline/sample-stages'
import { authorBriefOf } from './authored-stages'

const state = (decisions: VideoState['decisions'] = []): VideoState => ({
  request: {
    videoId: randomUUID(),
    kind: 'launch',
    productName: 'Acme Queue',
    brief: 'Launch the new approval queue for support teams.',
    autopilot: true,
    method: 'author',
  },
  brief: sampleBrief,
  script: sampleScript,
  decisions,
})

describe('the brief the film author works from', () => {
  it('carries the order, the closed brief and the locked script', () => {
    const brief = authorBriefOf(state())
    expect(brief).toContain('Launch the new approval queue for support teams.')
    expect(brief).toContain(sampleBrief.promise)
    expect(brief).toContain(sampleScript.beats[0]?.onScreen)
    expect(brief).toContain('Quarenta pedidos de aprovação')
  })

  it('carries the notes of a film sent back', () => {
    const brief = authorBriefOf(
      state([
        {
          gate: 'approve-film',
          round: 1,
          decision: 'revise',
          notes: 'The second line covers the first.',
        },
      ]),
    )
    expect(brief).toMatch(/Notes from the review[\s\S]*The second line covers the first\./)
  })

  it('has no notes section while nothing was sent back', () => {
    expect(authorBriefOf(state())).not.toMatch(/Notes from the review/)
  })
})
