/**
 * Motion blur drawn by the browser itself, one capture per frame. Before each frame is captured,
 * the page is measured at a few instants while the shutter is open; every element that moves
 * relative to its moving ancestor gets an SVG filter that lays copies of it along that path and
 * averages them. Blurring each mover before it is composited keeps what stands still sharp and
 * what passes behind it right.
 *
 * The copies are averaged in linear light, so the colours inside a mover mix as light does. Where
 * the streak thins out over the background, the copies leave the mover partly transparent, and
 * Chrome composites it over the background in sRGB: a white edge over black ramps evenly in sRGB
 * values, darker than a camera would draw it. Only blending whole frames avoids that, at one
 * capture per instant.
 *
 * The measuring and the filters run in the page (the two scripts below); how many copies, where
 * they go and how wide the filter reaches is worked out here, in `streakOf`.
 */
import { z } from 'zod'

/** The widest step, in px on screen, between two copies before a thin stroke reads as two. */
export const MAX_COPY_STEP_PX = 1.5
/** The most copies one filter lays; longer streaks are softened along their direction instead. */
export const MAX_COPIES = 8
/** Instants the page is measured at while the shutter is open; copies are placed between them. */
export const MEASURED_INSTANTS = 5
/** Below this travel in a frame, in px on screen, an element counts as holding still. */
export const MIN_TRAVEL_PX = 0.5
/**
 * How far, in px, a box may stray from scaling evenly before it counts as reshaped: a zoom scales
 * width and height alike, a text being typed grows only wider.
 */
export const MAX_RESHAPE_PX = 1
/**
 * How many times the next largest step between measured instants the largest one may be before
 * the move counts as a jump. Eased motion changes speed little within a frame; a jump does not.
 */
export const JUMP_RATIO = 4

/** A box in an element's own units: its CSS pixels before any transform of its ancestors. */
export type LocalBox = { x: number; y: number; width: number; height: number }

/** What the page measured of one element that moves while the shutter is open. */
export type Mover = {
  /** Where it is at each measured instant, in px on screen, relative to where it is at the frame. */
  path: [number, number][]
  /** Screen pixels per unit of the element's own space, along x and y. */
  scale: [number, number]
  /** What the element and everything inside it cover, in its own units. */
  box: LocalBox
}

/** How a mover's filter draws its streak, in the element's own units. */
export type Streak = {
  offsets: [number, number][]
  /** Standard deviation of the softening blur along x and y. */
  soften: [number, number]
  region: LocalBox
}

const pointSchema = z.tuple([z.number(), z.number()])
export const moversSchema = z.array(
  z.object({
    path: z.array(pointSchema).min(2),
    scale: pointSchema,
    box: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
  }),
)

function travelOf(path: readonly [number, number][]): number {
  let travel = 0
  for (let i = 1; i < path.length; i++)
    travel += Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1])
  return travel
}

/** Where the path is at `fraction` of the shutter, between the measured instants. */
function along(path: readonly [number, number][], fraction: number): [number, number] {
  const at = fraction * (path.length - 1)
  const i = Math.min(path.length - 2, Math.floor(at))
  const within = at - i
  const [x0, y0] = path[i]!
  const [x1, y1] = path[i + 1]!
  return [x0 + (x1 - x0) * within, y0 + (y1 - y0) * within]
}

/**
 * The streak of `mover`: a power of two copies, so a tree of halves averages them with equal
 * weight, each at the middle of its share of the shutter. When even `MAX_COPIES` would land more
 * than `MAX_COPY_STEP_PX` apart, a blur of half a step along the direction of travel joins them.
 */
export function streakOf(mover: Mover): Streak {
  const travel = travelOf(mover.path)
  const needed = Math.max(2, Math.ceil(travel / MAX_COPY_STEP_PX))
  const copies = Math.min(MAX_COPIES, 2 ** Math.ceil(Math.log2(needed)))
  const [sx, sy] = mover.scale
  const offsets = Array.from({ length: copies }, (_, j): [number, number] => {
    const [x, y] = along(mover.path, (j + 0.5) / copies)
    return [x / sx, y / sy]
  })
  const step = travel / copies
  let soften: [number, number] = [0, 0]
  if (step > MAX_COPY_STEP_PX) {
    const [x0, y0] = mover.path[0]!
    const [x1, y1] = mover.path.at(-1)!
    const chord = Math.hypot(x1 - x0, y1 - y0) || 1
    const sigma = step / 2
    soften = [
      (Math.abs(x1 - x0) / chord) * (sigma / sx),
      (Math.abs(y1 - y0) / chord) * (sigma / sy),
    ]
  }
  const xs = offsets.map(([x]) => x)
  const ys = offsets.map(([, y]) => y)
  const padX = 3 * soften[0] + 2
  const padY = 3 * soften[1] + 2
  const { box } = mover
  return {
    offsets,
    soften,
    region: {
      x: box.x + Math.min(0, ...xs) - padX,
      y: box.y + Math.min(0, ...ys) - padY,
      width: box.width + Math.max(0, ...xs) - Math.min(0, ...xs) + 2 * padX,
      height: box.height + Math.max(0, ...ys) - Math.min(0, ...ys) + 2 * padY,
    },
  }
}

/**
 * Defines, once in each page, the two functions the render calls on every frame, so a frame sends
 * a short call instead of the whole script:
 *
 * - `measure(t, half)` seeks to `MEASURED_INSTANTS` instants from `t - half` to `t + half`, then
 *   back to `t`, and returns every element that moves against whatever carries it (keeping them in
 *   `window.__loopreelMovers` for the filters);
 * - `apply(streaks)` gives each kept mover the filter of its streak, and takes the filter off every
 *   element that moved in the previous frame and holds still in this one.
 */
export const blurRuntimeScript = `window.__loopreelBlur = {
measure(t, half) {
  const count = ${MEASURED_INSTANTS}, still = ${MIN_TRAVEL_PX};
  const defs = document.getElementById('__loopreel_blur');
  const els = [...document.body.querySelectorAll('*')].filter((el) =>
    (el instanceof HTMLElement || el instanceof SVGGraphicsElement) &&
    !(el instanceof HTMLScriptElement) && !(defs && defs.contains(el)));
  const index = new Map(els.map((el, i) => [el, i]));
  const read = () => els.map((el) => {
    const r = el.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2, r.width, r.height];
  });
  const instants = [];
  for (let k = 0; k < count; k++) {
    window.seek(Math.max(0, t - half + (2 * half * k) / (count - 1)));
    instants.push(read());
  }
  window.seek(t);
  const base = read();
  const rects = els.map((el) => el.getBoundingClientRect());
  // What carries each element: a centre and a uniform scale at every instant, its own when it
  // moves, else its parent's. A shape held still inside a zooming camera follows the camera.
  const carried = new Array(els.length);
  const movers = [], kept = [];
  const none = { base: [0, 0], at: instants.map(() => [0, 0, 1]) };
  const frameOf = (i) => ({ base: [base[i][0], base[i][1]], at: instants.map((rs) => [rs[i][0], rs[i][1], rs[i][2] / base[i][2]]) });
  for (let i = 0; i < els.length; i++) {
    const parent = els[i].parentElement && index.get(els[i].parentElement);
    const from = parent === undefined ? none : carried[parent];
    if (base[i][2] === 0 || base[i][3] === 0 || instants.some((rs) => rs[i][2] === 0 && rs[i][3] === 0)) {
      carried[i] = from;
      continue;
    }
    // A box that changes shape rather than scale (a text growing as it is typed) is not moving.
    const reshaped = instants.some((rs) =>
      Math.abs(rs[i][2] - (base[i][2] * rs[i][3]) / base[i][3]) > ${MAX_RESHAPE_PX} ||
      Math.abs(rs[i][3] - (base[i][3] * rs[i][2]) / base[i][2]) > ${MAX_RESHAPE_PX});
    if (reshaped) { carried[i] = from; continue; }
    // Where the element is at each instant, against where its carrier would have taken it.
    const path = instants.map((rs, k) => {
      const [cx, cy, scale] = from.at[k];
      return [rs[i][0] - cx - scale * (base[i][0] - from.base[0]), rs[i][1] - cy - scale * (base[i][1] - from.base[1])];
    });
    const steps = [];
    for (let k = 1; k < path.length; k++) steps.push(Math.hypot(path[k][0] - path[k - 1][0], path[k][1] - path[k - 1][1]));
    const travel = steps.reduce((a, b) => a + b, 0);
    if (travel < still) {
      // Still, but zooming: what it holds is carried by its scale.
      const zooms = instants.some((rs) => Math.abs(rs[i][2] - base[i][2]) > ${MAX_RESHAPE_PX});
      carried[i] = zooms ? frameOf(i) : from;
      continue;
    }
    // Motion spreads over the shutter; a jump puts nearly all of it in one step: a cut, drawn sharp.
    const sorted = [...steps].sort((a, b) => b - a);
    if (sorted[0] > ${JUMP_RATIO} * sorted[1] + still) { carried[i] = frameOf(i); continue; }
    carried[i] = frameOf(i);
    const el = els[i], r = rects[i];
    let sx = 1, sy = 1;
    if (el instanceof HTMLElement && el.offsetWidth > 0 && el.offsetHeight > 0) {
      sx = r.width / el.offsetWidth; sy = r.height / el.offsetHeight;
    } else if (el instanceof SVGGraphicsElement && el.getScreenCTM()) {
      const m = el.getScreenCTM(); sx = Math.hypot(m.a, m.b); sy = Math.hypot(m.c, m.d);
    }
    // Everything the element draws: its box and every descendant's, kept to the frame and its travel.
    let left = r.left, top = r.top, right = r.right, bottom = r.bottom;
    for (let j = i + 1; j < els.length && el.contains(els[j]); j++) {
      const d = rects[j];
      if (d.width === 0 && d.height === 0) continue;
      left = Math.min(left, d.left); top = Math.min(top, d.top);
      right = Math.max(right, d.right); bottom = Math.max(bottom, d.bottom);
    }
    left = Math.max(left, -travel); top = Math.max(top, -travel);
    right = Math.min(right, innerWidth + travel); bottom = Math.min(bottom, innerHeight + travel);
    if (right <= left || bottom <= top) continue;
    kept.push(el);
    movers.push({
      path,
      scale: [sx || 1, sy || 1],
      box: { x: (left - r.left) / (sx || 1), y: (top - r.top) / (sy || 1), width: (right - left) / (sx || 1), height: (bottom - top) / (sy || 1) },
    });
  }
  window.__loopreelMovers = kept;
  return movers;
},
apply(streaks) {
  const NS = 'http://www.w3.org/2000/svg';
  let defs = document.getElementById('__loopreel_blur');
  if (!defs) {
    defs = document.createElementNS(NS, 'svg');
    defs.id = '__loopreel_blur';
    defs.setAttribute('width', '0'); defs.setAttribute('height', '0');
    defs.setAttribute('style', 'position:absolute;width:0;height:0;overflow:hidden');
    document.body.append(defs);
  }
  const state = window.__loopreelBlurState ??= { filtered: new Map(), next: 0 };
  const movers = window.__loopreelMovers || [];
  const now = new Set(movers);
  for (const [el, entry] of state.filtered) {
    if (now.has(el)) continue;
    el.style.filter = entry.authored;
    entry.filter.remove();
    state.filtered.delete(el);
  }
  const add = (parent, name, attributes) => {
    const node = document.createElementNS(NS, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    parent.append(node);
    return node;
  };
  movers.forEach((el, i) => {
    const streak = streaks[i];
    let entry = state.filtered.get(el);
    if (entry && entry.offsets.length !== streak.offsets.length) {
      entry.filter.remove();
      el.style.filter = entry.authored;
      state.filtered.delete(el);
      entry = undefined;
    }
    if (!entry) {
      const id = '__loopreel_blur_' + state.next++;
      const filter = add(defs, 'filter', { id, 'color-interpolation-filters': 'linearRGB', filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse' });
      const offsets = streak.offsets.map((_, k) => add(filter, 'feOffset', { in: 'SourceGraphic', result: 'c' + k }));
      let level = offsets.map((_, k) => 'c' + k);
      for (let depth = 0; level.length > 1; depth++) {
        const next = [];
        for (let k = 0; k < level.length; k += 2) {
          const result = 'h' + depth + '_' + k;
          add(filter, 'feComposite', { operator: 'arithmetic', in: level[k], in2: level[k + 1], k1: 0, k2: 0.5, k3: 0.5, k4: 0, result });
          next.push(result);
        }
        level = next;
      }
      const soften = add(filter, 'feGaussianBlur', { in: level[0], stdDeviation: '0' });
      entry = { filter, offsets, soften, authored: el.style.filter };
      state.filtered.set(el, entry);
      el.style.filter = (entry.authored ? entry.authored + ' ' : '') + 'url(#' + id + ')';
    }
    streak.offsets.forEach(([x, y], k) => { entry.offsets[k].setAttribute('dx', x.toFixed(3)); entry.offsets[k].setAttribute('dy', y.toFixed(3)); });
    entry.soften.setAttribute('stdDeviation', streak.soften[0].toFixed(3) + ' ' + streak.soften[1].toFixed(3));
    const { x, y, width, height } = streak.region;
    entry.filter.setAttribute('x', x.toFixed(1)); entry.filter.setAttribute('y', y.toFixed(1));
    entry.filter.setAttribute('width', width.toFixed(1)); entry.filter.setAttribute('height', height.toFixed(1));
  });
  return movers.length;
},
};`

/** Measures the movers at `t`, in seconds, with the shutter open `shutter` of a `frame` long. */
export const measureMoversScript = (t: number, frame: number, shutter: number) =>
  `window.__loopreelBlur.measure(${t}, ${(frame * shutter) / 2})`

/** Gives the movers just measured the filters of their `streaks`, in the same order. */
export const applyStreaksScript = (streaks: readonly Streak[]) =>
  `window.__loopreelBlur.apply(${JSON.stringify(streaks)})`
