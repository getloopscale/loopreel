import { describe, expect, it } from 'vitest'

import { cuesOf, CueError, tempoOf } from './cues'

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

describe('the tempo a film page declares', () => {
  it('reads the beats a minute the film is cut to', () => {
    expect(tempoOf(120)).toBe(120)
  })

  it('reads a page without a tempo as a film with none', () => {
    expect(tempoOf(undefined)).toBeUndefined()
  })

  it('refuses a tempo the score cannot drive at', () => {
    expect(() => tempoOf(80)).toThrow(
      new CueError('window.FILM.bpm is 80; it can be a whole number of 96 to 132'),
    )
    expect(() => tempoOf(118.5)).toThrow(CueError)
    expect(() => tempoOf('120')).toThrow(CueError)
  })
})
