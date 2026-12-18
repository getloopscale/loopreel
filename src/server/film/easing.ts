/**
 * The four timing curves of the LoopScale film, with the same numbers. Each takes the progress `x`
 * of a move, already limited to 0..1. The renderer has no such curves built in, so a move is
 * written as keyframes sampled from its curve (`sampled`).
 */
export const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

/** Progress of `t` between `a` and `b`, limited to 0..1. */
export const progress = (a: number, b: number, t: number) => clamp01((t - a) / (b - a))

/** Fast start, long settle: 1 - (1 - x)^4. Things that arrive. */
export const ramp = (x: number) => 1 - (1 - clamp01(x)) ** 4

/** Smoothstep: x^2 (3 - 2x). Fades and transitions. */
export const smooth = (x: number) => {
  const c = clamp01(x)
  return c * c * (3 - 2 * c)
}

/** Symmetric, slower at both ends than smooth: 8x^4, then 1 - 8(1 - x)^4. Travel across the frame. */
export const curve = (x: number) => {
  const c = clamp01(x)
  return c < 0.5 ? 8 * c ** 4 : 1 - 8 * (1 - c) ** 4
}

/** A bell around `a` of width `w`: a press that peaks at `a`. */
export const pulse = (t: number, a: number, w = 0.105) => Math.exp(-(((t - a) / w) ** 2))

/** Offsets 0..1 at which a move is sampled; 24 steps keep a 1 s move within a frame at 30 fps. */
export function sampled<T>(
  steps: number,
  at: (offset: number) => T,
): { offset: number; value: T }[] {
  if (!Number.isInteger(steps) || steps < 1)
    throw new RangeError(`steps must be a positive integer, got ${steps}`)
  return Array.from({ length: steps + 1 }, (_, i) => {
    const offset = i / steps
    return { offset, value: at(offset) }
  })
}
