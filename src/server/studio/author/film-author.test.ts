import { describe, expect, it } from 'vitest'

import {
  offBeatProblems,
  soundRuleProblems,
  boxContrast,
  lineMoments,
  neededContrast,
  readingFloorSeconds,
  readingSeconds,
  shortLines,
} from './film-author'

describe('the time a story line needs on screen', () => {
  it('asks 0.5 s and 0.3 s a word to read a line comfortably', () => {
    expect(readingSeconds('Type this week in one message')).toBeCloseTo(2.3)
  })

  it('asks 0.4 s of a line of one or two words', () => {
    expect(readingSeconds('Platewise')).toBe(0.4)
    expect(readingSeconds('Sold out')).toBe(0.4)
  })

  it('asks 2 s of the last line, so the viewer keeps it', () => {
    expect(readingSeconds('Type this week', true)).toBe(2)
  })

  it('calls a line cut off under three quarters of its comfortable time', () => {
    expect(readingFloorSeconds('Type this week in one message')).toBeCloseTo(1.725)
    expect(readingFloorSeconds('Sold out')).toBe(0.4)
    expect(readingFloorSeconds('Type this week', true)).toBe(2)
  })
})

describe('the story lines a viewer cannot finish', () => {
  const step = 0.1
  const held = (line: string, from: number, to: number, length: number) =>
    Array.from({ length }, (_, i) => (i >= from && i < to ? [line] : []))

  it('names a line of six words held for 1 s', () => {
    const reads = held('Type this week in one message', 10, 20, 40)

    const short = shortLines(reads, step)

    expect(short).toEqual([
      expect.objectContaining({ line: 'Type this week in one message', at: 1, shown: 1 }),
    ])
  })

  it('accepts the same line held for 2 s', () => {
    expect(shortLines(held('Type this week in one message', 10, 30, 40), step)).toEqual([])
  })

  it('judges a line by its longest stretch on screen', () => {
    const line = 'Type this week in one message'
    const reads = [...held(line, 0, 3, 5), ...held(line, 0, 20, 25)]

    expect(shortLines(reads, step)).toEqual([])
  })

  it('asks 2 s of the line still on screen when the film ends', () => {
    const reads = held('You cook', 30, 40, 40)

    expect(shortLines(reads, step)).toEqual([
      expect.objectContaining({ line: 'You cook', shown: 1, needed: 2 }),
    ])
  })
})

describe('the contrast of a story line against what is behind it', () => {
  const box = (...colours: [number, number, number][]) =>
    colours.flatMap(([r, g, b]) => [r, g, b, 255])

  it('measures white text over black as 21:1', () => {
    expect(boxContrast([255, 255, 255], box([0, 0, 0], [0, 0, 0]))?.median).toBeCloseTo(21)
  })

  it('leaves out the pixels of the glyphs themselves', () => {
    const pixels = box([255, 255, 255], [254, 254, 254], [0, 0, 0])

    expect(boxContrast([255, 255, 255], pixels)?.median).toBeCloseTo(21)
  })

  it('reports the darkest part of a ground that changes behind the line', () => {
    const ground = Array.from({ length: 20 }, (_, i): [number, number, number] =>
      i < 4 ? [200, 200, 200] : [0, 0, 0],
    )

    const result = boxContrast([255, 255, 255], box(...ground))

    expect(result?.median).toBeCloseTo(21)
    expect(result?.low).toBeLessThan(2)
  })

  it('finds no ground when the box is all glyph', () => {
    expect(boxContrast([255, 255, 255], box([255, 255, 255]))).toBeNull()
  })

  it('asks 3:1 of a line 40 px tall or more and 4.5:1 below', () => {
    expect(neededContrast(40)).toBe(3)
    expect(neededContrast(39)).toBe(4.5)
  })
})

describe('the moment to look at each story line', () => {
  it('takes the middle of its longest stretch on screen', () => {
    const reads = [[], ['A line'], ['A line'], ['A line'], [], ['A line'], []]

    expect(lineMoments(reads, 0.1).get('A line')).toBeCloseTo(0.2)
  })

  it('takes a line still on screen at the end up to the last sample', () => {
    const reads = [[], [], ['Last'], ['Last'], ['Last']]

    expect(lineMoments(reads, 0.5).get('Last')).toBeCloseTo(1.5)
  })
})

describe('the beat the big moments of a film land on', () => {
  it('accepts a whoosh, a pop and the result sound on the beat of a film cut to 120 BPM', () => {
    const cues = [
      { t: 2, sound: 'whoosh' as const },
      { t: 6.5, sound: 'pop' as const },
      { t: 40.01, sound: 'success' as const },
    ]

    expect(offBeatProblems(cues, 120, 'en-US')).toEqual([])
  })

  it('names a big moment more than a frame and a half off the beat', () => {
    expect(offBeatProblems([{ t: 6.37, sound: 'pop' as const }], 120, 'en-US')).toEqual([
      'en-US: the pop at 6.37 s is 0.13 s off the beat of 120 BPM; move it and its action to 6.5 s, a multiple of 0.5 s',
    ])
  })

  it('leaves the small sounds of the interface where the action is', () => {
    const cues = [
      { t: 3.13, sound: 'click' as const },
      { t: 3.31, sound: 'type' as const },
      { t: 4.07, sound: 'toggle' as const },
    ]

    expect(offBeatProblems(cues, 120, 'en-US')).toEqual([])
  })
})

describe('the rules of the sound of a film', () => {
  it('keeps one result sound and a closing hold with only the score', () => {
    const cues = [
      { t: 2, sound: 'whoosh' as const },
      { t: 30, sound: 'success' as const },
      { t: 41.9, sound: 'pop' as const },
    ]

    expect(soundRuleProblems(cues, 45, 'en-US')).toEqual([])
  })

  it('names a second result sound, since the result happens once', () => {
    const cues = [
      { t: 20, sound: 'success' as const },
      { t: 30, sound: 'success' as const },
    ]

    expect(soundRuleProblems(cues, 45, 'en-US')).toEqual([
      'en-US: the film plays success 2 times (at 20.00 s, 30.00 s); keep it for the one result the film builds to and give the others pop or toggle',
    ])
  })

  it('names a cue in the closing hold, which carries the score alone', () => {
    expect(soundRuleProblems([{ t: 43, sound: 'click' as const }], 45, 'en-US')).toEqual([
      'en-US: the click at 43.00 s plays in the closing hold, from 42.00 s; the ending carries the score alone, so move the action before it',
    ])
  })
})
