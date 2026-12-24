import { describe, expect, it } from 'vitest'

import { chooseTempo, TempoError } from './tempo'

describe('choosing the tempo of a score', () => {
  it('takes the beat near the tempo asked for when a pulse two thirds as fast lands as well', () => {
    // Measured on an ACE-Step track asked for 112 BPM: its 76 BPM pulse lands on as many onsets.
    const scores = [
      { bpm: 75.5, score: 3.51 },
      { bpm: 76, score: 5.46 },
      { bpm: 114, score: 5.46 },
      { bpm: 115, score: 3.52 },
      { bpm: 152, score: 4.44 },
    ]

    expect(chooseTempo(scores, 112)).toBe(114)
  })

  it('keeps a clearly stronger tempo far from the one asked for', () => {
    const scores = [
      { bpm: 100, score: 6 },
      { bpm: 125, score: 2 },
    ]

    expect(chooseTempo(scores, 120)).toBe(100)
  })

  it('gives the tempo in the octave of the one asked for', () => {
    expect(chooseTempo([{ bpm: 60, score: 4 }], 118)).toBe(120)
  })

  it('refuses a track where no tempo lands on any onset', () => {
    expect(() => chooseTempo([{ bpm: 120, score: 0 }], 120)).toThrow(TempoError)
  })
})
