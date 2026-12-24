import { randomUUID } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import type { VideoState } from '../../production/state'
import { sampleBrief, sampleScript } from '../../production/sample-stages'
import {
  authorBriefOf,
  beatStripTimes,
  fileProblems,
  jumpProblems,
  popProblems,
  stillProblems,
} from './stages'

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

describe('what a full decode says about a delivered film', () => {
  it('passes a 45 s film with every frame at 60 fps', () => {
    expect(fileProblems({ seconds: 45, frames: 2700, decodeErrors: '' }, 60)).toEqual([])
  })

  it('names a film that lost a second of frames when its parts were joined', () => {
    expect(fileProblems({ seconds: 45, frames: 2640, decodeErrors: '' }, 60)).toEqual([
      'the picture has 2640 frames where 45.00 s at 60 fps has 2700; a part of the render was lost or doubled',
    ])
  })

  it('names a film that does not decode cleanly', () => {
    const problems = fileProblems(
      { seconds: 45, frames: 2700, decodeErrors: '[h264 @ 0x1] error while decoding MB 12 3' },
      60,
    )

    expect(problems).toEqual([
      'the file does not decode cleanly: [h264 @ 0x1] error while decoding MB 12 3',
    ])
  })
})

describe('jumps of the whole picture', () => {
  it('accepts a cut that lands on a sound cue', () => {
    expect(jumpProblems([12.02], [{ t: 12, sound: 'whoosh' }])).toEqual([])
  })

  it('names a jump with no sound cue near it', () => {
    expect(jumpProblems([12.5], [{ t: 12, sound: 'whoosh' }])).toEqual([
      'the whole picture jumps at 12.50 s with no sound cue there; carry the subject across the change, or cut on a cue',
    ])
  })
})

describe('frames that pop', () => {
  it('names each frame that shows for itself alone, with its time', () => {
    expect(popProblems([120], 60)).toEqual([
      'one frame at 2.00 s differs from both frames around it while they match; show or move it over more than one frame',
    ])
  })

  it('passes a film without one', () => {
    expect(popProblems([], 60)).toEqual([])
  })
})

describe('stretches where nothing moves', () => {
  it('names a stretch of 15 frames or more before the closing hold', () => {
    expect(stillProblems([{ start: 10, end: 10.4 }], 45)).toEqual([
      'nothing moves from 10.00 s to 10.40 s; keep something moving through a hold (a slow drift of the camera or the subject) or cut sooner',
    ])
  })

  it('names a hold broken by a single changed frame as one stretch', () => {
    // As measured on a delivered film: one frame changes at 14.42 s inside a 0.6 s hold.
    expect(
      stillProblems(
        [
          { start: 14.1, end: 14.42 },
          { start: 14.42, end: 14.7 },
        ],
        45,
      ),
    ).toEqual([
      'nothing moves from 14.10 s to 14.70 s; keep something moving through a hold (a slow drift of the camera or the subject) or cut sooner',
    ])
  })

  it('lets a short film hold its closing frame for 15 % of its length', () => {
    expect(stillProblems([{ start: 3.5, end: Number.POSITIVE_INFINITY }], 4)).toEqual([])
    expect(stillProblems([{ start: 3.3, end: Number.POSITIVE_INFINITY }], 4)).toHaveLength(1)
  })

  it('lets the last 3 s hold still for the closing frame', () => {
    expect(stillProblems([{ start: 42.9, end: Number.POSITIVE_INFINITY }], 45)).toEqual([])
  })
})

describe('the four frames the director sees of a beat', () => {
  it('spans the join into the beat, the beat settled and its end', () => {
    expect(beatStripTimes({ start: 10, end: 14 })).toEqual([9.8, 10.2, 12, 13.75])
  })

  it('starts the first beat at the first frame', () => {
    expect(beatStripTimes({ start: 0, end: 2 })).toEqual([0, 0.2, 1, 1.75])
  })
})
