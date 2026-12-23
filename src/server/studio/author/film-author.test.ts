import { describe, expect, it } from 'vitest'

import { readingFloorSeconds, readingSeconds, shortLines } from './film-author'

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
