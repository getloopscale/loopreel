import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { FILM_AUTHOR_ASSETS } from './film-author'

type Track = (t: number) => number[]
type Kit = {
  camera: (keys: number[][]) => Track
  track: (keys: number[][]) => Track
  settle: (t: number, start: number, halfLife: number) => number
  carry: (t: number, at: number, speed: number, halfLife: number) => number
  spring: (t: number, start: number, seconds: number, overshoot?: number) => number
  steps: (t: number, fps?: number) => number
  drift: (t: number, start: number, speed?: number) => number
  hash: (i: number, seed?: number) => number
  noise: (x: number, seed?: number) => number
}

/** The kit the author's page loads, run as the page runs it: it sets `window.Film`. */
function loadKit(): Kit {
  const code = readFileSync(join(FILM_AUTHOR_ASSETS, 'kit.js'), 'utf8')
  const window: { Film?: Kit } = {}
  new Function('window', code)(window)
  if (!window.Film) throw new Error('kit.js did not set window.Film')
  return window.Film
}

const kit = loadKit()
const samples = (from: number, to: number, n = 200) =>
  Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n)

describe('the camera of the kit', () => {
  it('keeps the target of a dive from 1x to 8x on the same pixel', () => {
    // The target sits 440 px right and 160 px down of the frame centre at 1x, and stays there at 8x.
    const target = [1400, 700]
    const offset = [440, 160]
    const cam = kit.camera([
      [0, target[0] - offset[0], target[1] - offset[1], Math.log(1), 0],
      [2, target[0] - offset[0] / 8, target[1] - offset[1] / 8, Math.log(8), 0],
    ])
    for (const t of samples(0, 2)) {
      const [x = 0, y = 0, lz = 0] = cam(t)
      const z = Math.exp(lz)
      expect(Math.abs((target[0] - x) * z - offset[0])).toBeLessThan(0.5)
      expect(Math.abs((target[1] - y) * z - offset[1])).toBeLessThan(0.5)
    }
  })

  it('pans as the monotone track does when the zoom holds', () => {
    const keys = [
      [0, 0, 0, Math.log(2), 0],
      [1, 300, 100, Math.log(2), 0],
      [3, 500, 400, Math.log(2), 5],
    ]
    const cam = kit.camera(keys)
    const plain = kit.track(keys)
    for (const t of samples(0, 3)) expect(cam(t)).toEqual(plain(t))
  })
})

describe('the motion functions of the kit, in seconds', () => {
  it('settles halfway in one half-life and three quarters in two', () => {
    expect(kit.settle(1, 2, 0.4)).toBe(0)
    expect(kit.settle(2.4, 2, 0.4)).toBeCloseTo(0.5)
    expect(kit.settle(2.8, 2, 0.4)).toBeCloseTo(0.75)
  })

  it('carries the speed of a cut into the shot after it, then eases off', () => {
    const at = 5
    const speed = 600
    const halfLife = 0.3
    expect(kit.carry(at - 0.1, at, speed, halfLife)).toBe(0)
    const dt = 1e-4
    expect(
      (kit.carry(at + dt, at, speed, halfLife) - kit.carry(at, at, speed, halfLife)) / dt,
    ).toBeCloseTo(speed, 0)
    const far = (speed * halfLife) / Math.LN2
    expect(kit.carry(at + 10, at, speed, halfLife)).toBeCloseTo(far, 1)
  })

  it('springs to the overshoot it is given and settles within 2 % by its length', () => {
    const peak = Math.max(...samples(1, 2, 2000).map((t) => kit.spring(t, 1, 0.8, 0.12)))
    expect(peak).toBeCloseTo(1.12, 2)
    expect(kit.spring(1, 1, 0.8, 0.12)).toBe(0)
    for (const t of samples(1.8, 3))
      expect(Math.abs(kit.spring(t, 1, 0.8, 0.12) - 1)).toBeLessThanOrEqual(0.02)
  })

  it('holds each pose for a twelfth of a second', () => {
    expect(kit.steps(0.05)).toBe(0)
    expect(kit.steps(0.09)).toBeCloseTo(1 / 12)
    expect(kit.steps(0.5, 8)).toBe(0.5)
  })

  it('drifts 30 px a second from the start of a hold, the speed the floor sees as motion', () => {
    expect(kit.drift(3, 4)).toBe(0)
    expect(kit.drift(6, 4)).toBe(60)
    expect(kit.drift(6, 4, 10)).toBe(20)
  })
})

describe('the noise of the kit, for particles that seek', () => {
  it('gives the same value for the same input and another for another seed', () => {
    expect(kit.hash(7, 1)).toBe(kit.hash(7, 1))
    expect(kit.hash(7, 1)).not.toBe(kit.hash(7, 2))
    for (const i of samples(0, 100, 100)) {
      expect(kit.hash(i)).toBeGreaterThanOrEqual(0)
      expect(kit.hash(i)).toBeLessThan(1)
    }
  })

  it('moves smoothly between -1 and 1', () => {
    for (const x of samples(0, 20, 4000)) {
      const n = kit.noise(x, 3)
      expect(Math.abs(n)).toBeLessThanOrEqual(1)
      expect(Math.abs(kit.noise(x + 0.005, 3) - n)).toBeLessThan(0.05)
    }
  })
})
