import { describe, expect, it } from 'vitest'

import { cuesOf, CueError } from './cues'

describe('the sound cues a film page declares', () => {
  it('reads each cue in the order it plays', () => {
    expect(
      cuesOf(
        [
          { t: 4.2, sound: 'notify' },
          { t: 1, sound: 'click' },
        ],
        10,
      ),
    ).toEqual([
      { t: 1, sound: 'click' },
      { t: 4.2, sound: 'notify' },
    ])
  })

  it('reads a page without cues as a film without sound effects', () => {
    expect(cuesOf(undefined, 10)).toEqual([])
  })

  it('refuses a cue that plays after the film ends', () => {
    expect(() => cuesOf([{ t: 12, sound: 'click' }], 10)).toThrow(
      new CueError('cue 1 plays at 12 s, outside the 10 s film'),
    )
  })

  it('refuses a sound outside the studio library', () => {
    expect(() => cuesOf([{ t: 1, sound: 'explosion' }], 10)).toThrow(CueError)
  })
})
