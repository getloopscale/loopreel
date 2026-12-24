import { describe, expect, it } from 'vitest'

import {
  floorProblems,
  parseMeasure,
  productShare,
  productShareProblem,
  stillProblems,
  type FilmMeasure,
} from './floor'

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

    expect(productShare(timeline, { stills: [{ chapter: 1, product: true }] })).toBeCloseTo(0.7)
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

  it('leaves a still stretch of 6 s or less to a finer check', () => {
    const measure = { ...clean, frozen: [{ start: 10, end: 11 }] }

    expect(floorProblems(measure, 0.8)).toEqual([])
  })

  it('flags a sound track too quiet or peaking too high', () => {
    const measure = { ...clean, loudness: { integrated: -21.8, truePeak: -0.2 } }

    expect(floorProblems(measure, 0.8)).toEqual([
      'the sound track is -21.8 LUFS, expected -16 within 1.5',
      'the sound track peaks at -0.2 dBTP, above -1.5',
    ])
  })

  it('flags a film that shows the product less than 70% of the time', () => {
    expect(floorProblems(clean, 0.55)).toEqual([
      'the product is on screen 55% of the film, below 70%; show the screen where the words stand alone',
    ])
  })
})

describe('productShareProblem', () => {
  // Four chapters: 10 s of screen, 6 s of words, 4 s of screen, 8 s of words. 14 s of 28 s is 50%.
  const timeline = {
    duration: 28,
    chapters: [
      { start: 0, end: 10 },
      { start: 10, end: 16 },
      { start: 16, end: 20 },
      { start: 20, end: 28 },
    ],
  }
  const sheet = {
    stills: [
      { chapter: 0, product: true },
      { chapter: 2, product: true },
    ],
  }

  it('names the longest chapter without the product when the film shows it too little', () => {
    expect(productShareProblem(timeline, sheet)).toEqual({
      chapter: 3,
      problem:
        'the product is on screen 50% of the film, below 70%. This scene spends 8.0 s without a visible product screen. Show the workflow earlier or hold the result longer.',
    })
  })

  it('has nothing to say when the product holds the screen long enough', () => {
    expect(
      productShareProblem(timeline, { ...sheet, productSeconds: [10, 0, 4, 8] }),
    ).toBeUndefined()
  })

  it('targets the largest time loss even when every chapter shows the product briefly', () => {
    const measured = { ...sheet, productSeconds: [1, 5, 4, 7] }
    expect(productShare(timeline, measured)).toBeCloseTo(17 / 28)
    expect(productShareProblem(timeline, measured)?.chapter).toBe(0)
  })
})

describe('stretches where nothing moves', () => {
  it('names a stretch of 15 frames or more before the closing hold', () => {
    expect(stillProblems([{ start: 10, end: 10.4 }], 45)).toEqual([
      'nothing moves from 10.00 s to 10.40 s; keep something moving through a hold, about 30 px a second on a flat surface (a drift of the camera or the subject), or cut sooner',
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
      'nothing moves from 14.10 s to 14.70 s; keep something moving through a hold, about 30 px a second on a flat surface (a drift of the camera or the subject), or cut sooner',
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
