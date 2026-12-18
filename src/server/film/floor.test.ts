import { describe, expect, it } from 'vitest'

import { floorProblems, parseMeasure, productShare, type FilmMeasure } from './floor'

const clean: FilmMeasure = {
  black: [],
  frozen: [],
  loudness: { integrated: -16.2, truePeak: -1.8 },
}

describe('parseMeasure', () => {
  it('reads black, frozen and loudness from an ffmpeg log, a freeze that never ends included', () => {
    const log = [
      '[blackdetect @ 0x1] black_start:0 black_end:1 black_duration:1',
      '[freezedetect @ 0x2] lavfi.freezedetect.freeze_start: 3',
      '[Parsed_ebur128_2 @ 0x3] Summary:',
      '    I:         -21.8 LUFS',
      '    Peak:      -20.8 dBFS',
    ].join('\n')

    expect(parseMeasure(log)).toEqual({
      black: [{ start: 0, end: 1 }],
      frozen: [{ start: 3, end: Number.POSITIVE_INFINITY }],
      loudness: { integrated: -21.8, truePeak: -20.8 },
    })
  })
})

describe('productShare', () => {
  it('counts the time of the chapters whose still shows the product', () => {
    const timeline = {
      duration: 10,
      chapters: [
        { title: 'a', start: 0, end: 2, transition: 'cut' as const, mark: 1 },
        { title: 'b', start: 2, end: 9, transition: 'cut' as const, mark: 8 },
        { title: 'c', start: 9, end: 10, transition: 'cut' as const, mark: 9.5 },
      ],
    }

    expect(productShare(timeline, (i) => i === 1)).toBeCloseTo(0.7)
  })
})

describe('floorProblems', () => {
  it('passes a clean film that shows the product most of the time', () => {
    expect(floorProblems(clean, 0.8)).toEqual([])
  })

  it('names each black and frozen stretch with its times', () => {
    const measure = {
      ...clean,
      black: [{ start: 12, end: 12.5 }],
      frozen: [{ start: 30, end: 38 }],
    }

    expect(floorProblems(measure, 0.8)).toEqual([
      'the picture is black from 12.0 s to 12.5 s; a scene did not render',
      'nothing moves from 30.0 s to 38.0 s, longer than 6 s; animate the state or cut sooner',
    ])
  })

  it('flags a narrated track too quiet or peaking too high', () => {
    const measure = { ...clean, loudness: { integrated: -21.8, truePeak: -0.2 } }

    expect(floorProblems(measure, 0.8)).toEqual([
      'the narrated track is -21.8 LUFS, expected -16 within 1.5',
      'the narrated track peaks at -0.2 dBTP, above -1.5',
    ])
  })

  it('flags a film that shows the product less than 70% of the time', () => {
    expect(floorProblems(clean, 0.55)).toEqual([
      'the product is on screen 55% of the film, below 70%; show the screen where the words stand alone',
    ])
  })
})
