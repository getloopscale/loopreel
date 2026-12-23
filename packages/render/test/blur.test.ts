import { describe, expect, it } from 'vitest'

import { MAX_COPIES, MAX_COPY_STEP_PX, streakOf, type Mover } from '../src/blur'

const mover = (path: [number, number][], scale: [number, number] = [1, 1]): Mover => ({
  path,
  scale,
  box: { x: 0, y: 0, width: 300, height: 300 },
})

describe('the streak of a moving element', () => {
  it('lays copies no farther apart than a step along the path', () => {
    const streak = streakOf(
      mover([
        [-5, 0],
        [-2.5, 0],
        [0, 0],
        [2.5, 0],
        [5, 0],
      ]),
    )

    const xs = streak.offsets.map(([x]) => x)
    for (let i = 1; i < xs.length; i++)
      expect(xs[i]! - xs[i - 1]!).toBeLessThanOrEqual(MAX_COPY_STEP_PX)
    expect(xs[0]).toBeCloseTo(-5 + 10 / (2 * xs.length), 5)
    expect(xs.at(-1)).toBeCloseTo(5 - 10 / (2 * xs.length), 5)
  })

  it('takes a power of two copies, so a tree of halves averages them evenly', () => {
    const counts = [2, 7, 30, 46, 300].map(
      (travel) =>
        streakOf(
          mover([
            [-travel / 2, 0],
            [0, 0],
            [travel / 2, 0],
          ]),
        ).offsets.length,
    )

    for (const count of counts) expect(Math.log2(count) % 1).toBe(0)
    expect(Math.max(...counts)).toBe(MAX_COPIES)
  })

  it('softens a streak too long for its copies along the direction it moves', () => {
    const streak = streakOf(
      mover([
        [-300, 0],
        [0, 0],
        [300, 0],
      ]),
    )

    const step = 600 / MAX_COPIES
    expect(streak.soften[0]).toBeCloseTo(step / 2, 5)
    expect(streak.soften[1]).toBe(0)
  })

  it('does not soften a streak its copies already cover', () => {
    expect(
      streakOf(
        mover([
          [-5, 0],
          [0, 0],
          [5, 0],
        ]),
      ).soften,
    ).toEqual([0, 0])
  })

  it('follows a curved path through the measured instants', () => {
    const streak = streakOf(
      mover([
        [-10, 10],
        [-5, 2.5],
        [0, 0],
        [5, 2.5],
        [10, 10],
      ]),
    )

    const middle = streak.offsets[streak.offsets.length / 2]!
    expect(middle[1]).toBeLessThan(2)
  })

  it('turns screen pixels into the element own units under a scaled ancestor', () => {
    const streak = streakOf(
      mover(
        [
          [-5, 0],
          [0, 0],
          [5, 0],
        ],
        [2, 2],
      ),
    )

    // The first copy sits at -5 + 10 / 16 px on screen, half that in the element's own units.
    expect(streak.offsets[0]![0]).toBeCloseTo((-5 + 10 / 16) / 2, 5)
  })

  it('opens the filter region wide enough for every copy', () => {
    const streak = streakOf(
      mover([
        [-20, 0],
        [0, 0],
        [20, 0],
      ]),
    )

    expect(streak.region.x).toBeLessThanOrEqual(-20)
    expect(streak.region.x + streak.region.width).toBeGreaterThanOrEqual(320)
  })
})
