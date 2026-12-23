/**
 * Turns a timeline and one scene per chapter into a HyperFrames composition: plain HTML, the
 * brand's fonts and one fixed script that LoopReel owns. The script puts every move at the time it
 * is asked for, so any frame can be drawn alone and out of order, and a chapter renders without
 * the ones before it. No GSAP (its licence is proprietary): moves are Web Animations, sampled from
 * the curves in `easing.ts`, and paused.
 */
import {
  DESIGN_FRAME,
  type CameraMove,
  type Primitive,
  type Ratio,
  type Scene,
} from '../../../shared/scene'
import { TRANSITION_HALF_SECONDS, type Timeline, type Transition } from '../../../shared/timeline'
import { curve, progress, pulse, ramp, sampled, smooth } from './easing'
import { driftOf } from './plan'
import { DEFAULT_BRAND, paletteOf, type Brand, type StageTexture } from '../../../shared/brand'

type Keyframe = Record<string, string | number> & { offset: number }

/** One move of one element, from `start` for `duration`, both in absolute seconds. */
export type Track = { target: string; start: number; duration: number; keyframes: Keyframe[] }
/** A line typed out: the first ceil(length x progress) characters show. */
export type TextTrack = { target: string; start: number; duration: number; text: string }

export class SceneCountError extends Error {
  constructor(chapters: number, scenes: number) {
    super(`the timeline has ${chapters} chapters but ${scenes} scenes were given`)
    this.name = 'SceneCountError'
  }
}

/** How long a word takes to rise, and the gap between words, from the LoopScale film. */
const WORD_RISE_SECONDS = 0.65
const WORD_FADE_SECONDS = 0.4
const WORD_STAGGER_SECONDS = 0.067
/** A panel rises 65 px from 95% of its size in 0.86 s, and is opaque after 0.31 s. */
const PANEL_RISE_SECONDS = 0.86
const LEAVE_SECONDS = 0.3
const PENCIL_SECONDS = 0.56
const CHECK_SECONDS = 0.26

const round = (n: number) => Math.round(n * 1000) / 1000

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

/** JSON safe inside a script element: no `</script>` and no HTML comment can close it. */
const scriptJson = (value: unknown) =>
  JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')

const frames = (steps: number, at: (x: number) => Record<string, string | number>): Keyframe[] =>
  sampled(steps, at).map(({ offset, value }) => ({ ...value, offset: round(offset) }))

const stepsFor = (seconds: number) => Math.max(4, Math.ceil(seconds * 24))

function transitionTrack(
  target: string,
  transition: Transition,
  start: number,
  frame: { width: number; height: number },
): Track | undefined {
  if (transition === 'cut') return undefined
  const span = 2 * TRANSITION_HALF_SECONDS
  const radius = Math.hypot(frame.width, frame.height) / 2 + 10
  const at = (x: number): Record<string, string | number> => {
    const a = smooth(x)
    switch (transition) {
      case 'fade':
        return { opacity: round(a) }
      case 'circle':
        return {
          clipPath: `circle(${round(radius * a)}px at ${frame.width / 2}px ${frame.height / 2}px)`,
        }
      case 'slide-left':
        return { clipPath: `inset(0px 0px 0px ${round(frame.width * (1 - a))}px)` }
      case 'slide-up':
        return { clipPath: `inset(${round(frame.height * (1 - a))}px 0px 0px 0px)` }
    }
  }
  return {
    target,
    start: start - TRANSITION_HALF_SECONDS,
    duration: span,
    keyframes: frames(stepsFor(span), at),
  }
}

/** Rises `distance` px into place from `1 - zoom` of its size, as panels do in the LoopScale film. */
function riseTrack(target: string, start: number, distance: number, zoom: number): Track {
  return {
    target,
    start,
    duration: PANEL_RISE_SECONDS,
    keyframes: frames(stepsFor(PANEL_RISE_SECONDS), (x) => {
      const a = ramp(progress(0, 0.86 / PANEL_RISE_SECONDS, x))
      return {
        transform: `translateY(${round(distance * (1 - a))}px) scale(${round(1 - zoom * (1 - a))})`,
        opacity: round(smooth(progress(0, 0.31 / PANEL_RISE_SECONDS, x))),
      }
    }),
  }
}

function fadeTrack(
  target: string,
  start: number,
  seconds: number,
  from: number,
  to: number,
): Track {
  return {
    target,
    start,
    duration: seconds,
    keyframes: frames(stepsFor(seconds), (x) => ({
      opacity: round(from + (to - from) * smooth(x)),
    })),
  }
}

const ANCHOR = { start: '0', center: '-50%', end: '-100%' } as const
const ORIGIN = { start: 'left', center: 'center', end: 'right' } as const

type Built = { html: string; tracks: Track[]; texts: TextTrack[] }

/** The brand's three faces: the interface, code, and the serif of the title cards. */
const FAMILY = {
  sans: "'Hanken Grotesk', sans-serif",
  mono: "'JetBrains Mono', monospace",
  serif: "'Source Serif 4', serif",
} as const
const TRACKING = { sans: '-0.025em', mono: '0', serif: '-0.015em' } as const

function textStyle(p: Extract<Primitive, { kind: 'words' | 'typing' | 'label' }>) {
  const family = FAMILY[p.font]
  const tracking = TRACKING[p.font]
  return [
    `left:${p.x}px`,
    `top:${p.y}px`,
    `translate:${ANCHOR[p.align]} 0`,
    `font-family:${family}`,
    `font-size:${p.size}px`,
    `font-weight:${p.weight}`,
    `letter-spacing:${tracking}`,
    `color:var(--${p.color})`,
  ].join(';')
}

const fitAttributes = (id: string, p: { maxWidth?: number; align: keyof typeof ORIGIN }) =>
  p.maxWidth === undefined
    ? `class="fit"`
    : `class="fit" id="${id}f" data-max-width="${p.maxWidth}" style="transform-origin:${ORIGIN[p.align]} center"`

/** An edit that reached the renderer without the field it types into placed on a screen. */
export class UnplacedEditError extends Error {
  constructor(field: string) {
    super(`the edit of the field "${field}" has no box and style; aim it at a placed screen first`)
    this.name = 'UnplacedEditError'
  }
}

/** A measured CSS colour, or transparent: nothing else reaches a style attribute. */
const cssColor = (value: string) =>
  /^rgba?\([0-9.,\s%]+\)$/.test(value) ? value : 'rgba(0, 0, 0, 0)'
/** A measured font stack with only the characters a family name needs. */
const cssFamily = (value: string) => value.replace(/[^A-Za-z0-9 ,'"-]/g, '').replace(/"/g, "'")

/** A scroll that reached the renderer without the list it moves placed on a screen. */
export class UnplacedScrollError extends Error {
  constructor(list: string) {
    super(`the scroll of the list "${list}" has no box or still; aim it at a placed screen first`)
    this.name = 'UnplacedScrollError'
  }
}

function buildScroll(p: Extract<Primitive, { kind: 'scroll' }>, id: string, start: number): Built {
  const { box, file, offset } = p
  if (!box || !file || offset === undefined) throw new UnplacedScrollError(p.list)
  return {
    // The still of all the list's rows sits exactly over the list, so nothing shows until it
    // moves; only the rows move, inside the list's own bounds.
    html: `<div class="prim scroll" id="${id}" style="left:${round(box.x)}px;top:${round(box.y)}px;width:${round(box.width)}px;height:${round(box.height)}px"><img id="${id}i" src="assets/${file}" alt="" /></div>`,
    tracks: [
      fadeTrack(id, start, FRAME_SECONDS, 0, 1),
      {
        target: `${id}i`,
        start,
        duration: p.duration,
        keyframes: frames(stepsFor(p.duration), (x) => ({
          transform: `translateY(${round(-offset * smooth(x))}px)`,
        })),
      },
    ],
    texts: [],
  }
}

function buildEdit(p: Extract<Primitive, { kind: 'edit' }>, id: string, start: number): Built {
  const { box, style } = p
  if (!box || !style) throw new UnplacedEditError(p.field)
  const typed = start + p.selectFor
  const text = [
    `padding:${round(style.paddingY)}px ${round(style.paddingX)}px`,
    `font-family:${cssFamily(style.fontFamily)}`,
    `font-size:${round(style.fontSize)}px`,
    `font-weight:${style.fontWeight}`,
    `line-height:${round(style.lineHeight)}px`,
    `color:${cssColor(style.color)}`,
  ].join(';')
  return {
    // The field's own text stays on the still under a selection, then the field is painted over
    // in its own colour and the new text is typed in its own type, wrapping inside the field.
    html: `<div class="prim edit" id="${id}" style="left:${round(box.x)}px;top:${round(box.y)}px;width:${round(box.width)}px;height:${round(box.height)}px"><div class="edit-select" id="${id}s"></div><div class="edit-fill" id="${id}f" style="background:${cssColor(style.background)}"></div><div class="edit-text" style="${text}"><span id="${id}t"></span><span class="edit-caret" id="${id}c" style="background:${cssColor(style.color)}"></span></div></div>`,
    tracks: [
      fadeTrack(`${id}s`, start, 0.15, 0, 0.4),
      fadeTrack(`${id}f`, typed, 1 / 30, 0, 1),
      fadeTrack(`${id}c`, typed, 1 / 30, 0, 1),
    ],
    texts: [{ target: `${id}t`, start: typed, duration: p.duration, text: p.text }],
  }
}

/** One frame of the film: a swap of screen states happens within it. */
const FRAME_SECONDS = 1 / 30

/**
 * The images of a scene that swap one screen state for another: each pair shares a box, and one
 * comes in at the instant the other leaves. Indexes of the outgoing and the incoming image.
 */
function swapsOf(primitives: readonly Primitive[]): { out: Set<number>; in: Set<number> } {
  const out = new Set<number>()
  const incoming = new Set<number>()
  const same = (a: number, b: number) => Math.abs(a - b) < 0.5
  primitives.forEach((a, i) => {
    if (a.kind !== 'image' || a.leave === undefined) return
    const leave = a.leave
    primitives.forEach((b, j) => {
      if (b.kind !== 'image' || j === i) return
      const shared =
        same(a.x, b.x) && same(a.y, b.y) && same(a.width, b.width) && same(a.height, b.height)
      if (shared && Math.abs(b.at - leave) < 0.05) {
        out.add(i)
        incoming.add(j)
      }
    })
  })
  return { out, in: incoming }
}

function build(
  p: Primitive,
  id: string,
  start: number,
  chapterEnd: number,
  swappedIn = false,
): Built {
  switch (p.kind) {
    case 'edit':
      return buildEdit(p, id, start)
    case 'scroll':
      return buildScroll(p, id, start)
    case 'words': {
      const words = p.text.split(/\s+/)
      const rise = 1.28 * 0.53 * p.size
      const tracks = words.map((_, k) => ({
        target: `${id}w${k}`,
        start: start + k * WORD_STAGGER_SECONDS,
        duration: WORD_RISE_SECONDS,
        keyframes: frames(stepsFor(WORD_RISE_SECONDS), (x) => ({
          transform: `translateY(${round(rise * (1 - ramp(x)))}px)`,
          opacity: round(smooth(progress(0, WORD_FADE_SECONDS / WORD_RISE_SECONDS, x))),
        })),
      }))
      const spans = words
        .map(
          (word, k) =>
            `<span class="mask"><span class="word" id="${id}w${k}">${escapeHtml(word)}</span></span>`,
        )
        .join(' ')
      return {
        html: `<div class="prim line" id="${id}" style="${textStyle(p)}"><span ${fitAttributes(id, p)}>${spans}</span></div>`,
        tracks,
        texts: [],
      }
    }
    case 'typing': {
      return {
        html: `<div class="prim line" id="${id}" style="${textStyle(p)}"><span ${fitAttributes(id, p)}><span id="${id}t"></span><span class="caret" id="${id}c"></span></span></div>`,
        tracks: [
          fadeTrack(id, start, 0.2, 0, 1),
          // The caret holds while the line is typed and goes once it is done.
          {
            target: `${id}c`,
            start,
            duration: p.duration + 0.6,
            keyframes: [
              { opacity: 1, offset: 0 },
              { opacity: 1, offset: 0.99 },
              { opacity: 0, offset: 1 },
            ],
          },
        ],
        texts: [{ target: `${id}t`, start, duration: p.duration, text: p.text }],
      }
    }
    case 'label':
      return {
        html: `<div class="prim line" id="${id}" style="${textStyle(p)}"><span ${fitAttributes(id, p)}>${escapeHtml(p.text)}</span></div>`,
        tracks: [riseTrack(id, start, 24, 0)],
        texts: [],
      }
    case 'panel':
      return {
        html: `<div class="prim panel" id="${id}" style="left:${p.x}px;top:${p.y}px;width:${p.width}px;height:${p.height}px;border-radius:${p.radius}px"></div>`,
        tracks: [riseTrack(id, start, 65, 0.05)],
        texts: [],
      }
    case 'cursor': {
      const until =
        p.clickAt === undefined ? p.duration : Math.max(p.duration, p.clickAt - p.at + 0.3)
      const distance = Math.hypot(p.to.x - p.from.x, p.to.y - p.from.y)
      return {
        html: `<div class="prim cursor" id="${id}"><svg width="44" height="54" viewBox="0 0 44 54"><path d="M4 3 L4 42 L15 32 L23 50 L31 46 L23 29 L38 29 Z" fill="#FFFFFF" stroke="#111415" stroke-width="3" stroke-linejoin="round"/></svg></div>`,
        tracks: [
          {
            target: id,
            start,
            duration: until,
            keyframes: frames(stepsFor(until), (x) => {
              const t = x * until
              const k = curve(progress(0, p.duration, t))
              const press = p.clickAt === undefined ? 0 : pulse(t, p.clickAt - p.at)
              const cx = p.from.x + (p.to.x - p.from.x) * k
              const cy =
                p.from.y + (p.to.y - p.from.y) * k - 0.15 * distance * Math.sin(Math.PI * k)
              return {
                transform: `translate(${round(cx)}px, ${round(cy)}px) rotate(-11deg) scale(${round(1 - 0.19 * press)})`,
                opacity: round(smooth(progress(0, 0.2, t))),
              }
            }),
          },
        ],
        texts: [],
      }
    }
    case 'pencil': {
      const w = p.width
      return {
        html: `<svg class="prim" id="${id}" style="left:${p.x}px;top:${p.y - 10}px" width="${w}" height="20" viewBox="0 0 ${w} 20"><path id="${id}s" d="M2 12 Q ${round(w / 4)} 6 ${round(w / 2)} 11 T ${w - 2} 9" pathLength="1" fill="none" stroke="var(--${p.color})" stroke-width="5" stroke-linecap="round" stroke-dasharray="1"/></svg>`,
        tracks: [
          {
            target: `${id}s`,
            start,
            duration: PENCIL_SECONDS,
            keyframes: frames(stepsFor(PENCIL_SECONDS), (x) => ({
              strokeDashoffset: round(1 - ramp(x)),
            })),
          },
        ],
        texts: [],
      }
    }
    case 'check':
      return {
        html: `<div class="prim check" id="${id}" style="left:${p.x}px;top:${p.y}px;width:${p.size}px;height:${p.size}px"><svg viewBox="0 0 24 24" width="${p.size}" height="${p.size}"><path id="${id}s" d="M6.5 12.5 L10.5 16.5 L17.5 8" pathLength="1" fill="none" stroke="var(--surface)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="1"/></svg></div>`,
        tracks: [
          {
            target: id,
            start,
            duration: CHECK_SECONDS,
            keyframes: frames(stepsFor(CHECK_SECONDS), (x) => ({
              transform: `scale(${round(ramp(x))})`,
            })),
          },
          {
            target: `${id}s`,
            start: start + 0.03,
            duration: 0.18,
            keyframes: frames(6, (x) => ({ strokeDashoffset: round(1 - smooth(x)) })),
          },
        ],
        texts: [],
      }
    case 'image': {
      const to = p.to ?? p.from
      const reframe = Math.max(0.5, chapterEnd - start)
      return {
        html: imageHtml(p, id),
        tracks: [
          // A new state of the screen already on show replaces it in place, so only what changed
          // moves; a screen that comes in on its own rises into place.
          swappedIn ? fadeTrack(id, start, FRAME_SECONDS, 0, 1) : riseTrack(id, start, 65, 0.05),
          {
            target: `${id}i`,
            start,
            duration: reframe,
            keyframes: frames(stepsFor(reframe), (x) => {
              const k = smooth(x)
              const mix = (a: number, b: number) => round(a + (b - a) * k)
              return {
                transformOrigin: `${mix(p.from.focusX, to.focusX) * 100}% ${mix(p.from.focusY, to.focusY) * 100}%`,
                transform: `scale(${mix(p.from.zoom, to.zoom)})`,
              }
            }),
          },
        ],
        texts: [],
      }
    }
  }
}

/** The height of a window's bar for a window `width` px wide, in design px. */
export const chromeBarOf = (width: number) => Math.round(Math.min(48, Math.max(24, width * 0.026)))

const DOTS = '<span class="dots"><i></i><i></i><i></i></span>'

/**
 * An image in its box. A screen in a window gets its bar above the box, so the still and its named
 * elements stay at the coordinates the screen builder measured.
 */
function imageHtml(p: Extract<Primitive, { kind: 'image' }>, id: string): string {
  const img = `<img id="${id}i" src="assets/${p.asset}" alt="" />`
  if (p.chrome === 'none')
    return `<div class="prim image" id="${id}" style="left:${p.x}px;top:${p.y}px;width:${p.width}px;height:${p.height}px;border-radius:${p.radius}px">${img}</div>`
  const bar = chromeBarOf(p.width)
  const title = p.title ? escapeHtml(p.title) : ''
  const label =
    p.chrome === 'browser'
      ? `<span class="address">${title}</span>`
      : `<span class="name">${title}</span>`
  const radius = Math.min(p.radius, 18)
  return `<div class="prim image window ${p.chrome}" id="${id}" style="left:${p.x}px;top:${p.y - bar}px;width:${p.width}px;height:${p.height + bar}px;border-radius:${radius}px"><div class="bar" style="height:${bar}px;font-size:${Math.round(bar * 0.42)}px">${DOTS}${label}</div><div class="screen" style="height:${p.height}px">${img}</div></div>`
}

/** Where the camera is: its zoom and the offset that puts the scene's point in view. */
export type CameraState = { zoom: number; tx: number; ty: number }

/**
 * The camera at `t` seconds into a chapter: wide until its first move, easing from one framing to
 * the next during each move. The offset is held so the frame never shows past the scene's edges.
 */
export function cameraAt(
  moves: readonly CameraMove[],
  t: number,
  frame: { width: number; height: number },
): CameraState {
  let from = { zoom: 1, tx: 0, ty: 0 }
  for (const move of moves) {
    if (t <= move.at) break
    const offset = (point: number, size: number) =>
      Math.min(0, Math.max(size * (1 - move.zoom), size / 2 - move.zoom * point))
    const to = {
      zoom: move.zoom,
      tx: offset(move.x, frame.width),
      ty: offset(move.y, frame.height),
    }
    if (t >= move.at + move.duration) {
      from = to
      continue
    }
    // Equal ratios feel like equal steps. Interpolate the two projected views with the
    // same weight so a point that belongs on one pixel at both ends stays there throughout.
    const k = smooth((t - move.at) / move.duration)
    const logRatio = Math.log(to.zoom / from.zoom)
    const weight = logRatio === 0 ? k : Math.expm1(k * logRatio) / Math.expm1(logRatio)
    const mix = (a: number, b: number) => a + (b - a) * weight
    return { zoom: mix(from.zoom, to.zoom), tx: mix(from.tx, to.tx), ty: mix(from.ty, to.ty) }
  }
  return from
}

function cameraTrack(
  target: string,
  moves: readonly CameraMove[],
  start: number,
  end: number,
  frame: { width: number; height: number },
): Track {
  const span = Math.max(0.5, end - start)
  return {
    target,
    start,
    duration: span,
    keyframes: frames(stepsFor(span), (x) => {
      const { zoom, tx, ty } = cameraAt(moves, x * span, frame)
      return { transform: `translate(${tx}px, ${ty}px) scale(${zoom})` }
    }),
  }
}

/** The script every composition carries; the only script in it. */
export const RUNTIME = `(() => {
  const spec = JSON.parse(document.getElementById('film-spec').textContent);
  const moves = spec.tracks.map((t) => {
    const move = document.getElementById(t.target).animate(t.keyframes, {
      delay: t.start * 1000, duration: t.duration * 1000, fill: 'both', easing: 'linear',
    });
    move.pause();
    return move;
  });
  const typed = spec.texts.map((t) => ({ ...t, el: document.getElementById(t.target) }));
  const clips = Array.from(document.querySelectorAll('.clip[data-start]'));
  const fitted = Array.from(document.querySelectorAll('[data-max-width]'));
  let fit = false;
  function fitLines() {
    for (const el of fitted) {
      el.style.transform = 'none';
      const max = Number(el.dataset.maxWidth);
      const scale = el.scrollWidth > max ? max / el.scrollWidth : 1;
      el.style.transform = scale < 1 ? 'scaleX(' + scale + ')' : '';
      el.dataset.fitScale = String(scale);
    }
    fit = true;
  }
  function renderAt(time) {
    if (!fit && document.fonts.status === 'loaded') fitLines();
    for (const clip of clips) {
      const start = Number(clip.dataset.start);
      const end = start + Number(clip.dataset.duration);
      clip.style.visibility = time >= start && time < end ? 'visible' : 'hidden';
    }
    for (const move of moves) move.currentTime = time * 1000;
    for (const t of typed) {
      const p = Math.min(1, Math.max(0, (time - t.start) / t.duration));
      t.el.textContent = t.text.slice(0, Math.ceil(t.text.length * p));
    }
  }
  window.__loopreel = {
    renderAt,
    ready: () => document.fonts.ready.then(fitLines),
    fitReport: () => fitted.map((el) => ({ id: el.id, scale: Number(el.dataset.fitScale || 1) })),
    layoutAt: (chapter, screensOnly = false) => {
      const clip = chapter === undefined ? clips.find((c) => c.style.visibility === 'visible') : clips[chapter];
      if (!clip) return [];
      // Boxes are given in the scene's own coordinates, as if the camera were wide.
      const cam = clip.querySelector('.camera');
      const matrix = cam ? new DOMMatrix(getComputedStyle(cam).transform) : new DOMMatrix();
      const inverse = matrix.inverse();
      const unzoom = (r) => {
        const a = inverse.transformPoint(new DOMPoint(r.x, r.y));
        const b = inverse.transformPoint(new DOMPoint(r.x + r.width, r.y + r.height));
        return { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y };
      };
      const placed = [];
      for (const el of clip.querySelectorAll(screensOnly ? '.prim.image' : '.prim')) {
        const screen = el.classList.contains('image') && el.querySelector('img[src^="assets/screen-"]');
        if (screensOnly && !screen) continue;
        let opacity = Number(getComputedStyle(clip).opacity);
        for (let n = el; n && n !== clip; n = n.parentElement) opacity *= Number(getComputedStyle(n).opacity);
        if (opacity < 0.5) continue;
        const kind = el.classList.contains('line') ? 'text'
          : el.classList.contains('panel') ? 'panel'
          : el.classList.contains('image') ? 'image'
          : el.classList.contains('cursor') ? 'cursor' : 'mark';
        const seen = (kind === 'text' ? el.querySelector('.fit') || el : el).getBoundingClientRect();
        const box = unzoom(seen);
        const view = { x: seen.x, y: seen.y, width: seen.width, height: seen.height };
        if (box.width < 1 || box.height < 1) continue;
        const edited = el.classList.contains('edit') ? el.querySelector('.edit-text') : null;
        const text = kind === 'text' ? el.textContent.trim() : edited ? edited.textContent.trim() : '';
        if (kind === 'text' && text === '') continue;
        // A field edited on camera: its typed text must fit inside the field it replaces.
        const overflows = edited ? edited.scrollHeight > edited.clientHeight + 1 || edited.scrollWidth > edited.clientWidth + 1 : false;
        placed.push({ id: el.id, kind, x: box.x, y: box.y, width: box.width, height: box.height, view, ...(screen ? { product: true } : {}), ...(text ? { text } : {}), ...(overflows ? { overflows } : {}) });
      }
      return placed;
    },
  };
  window.addEventListener('hf-seek', (event) => renderAt(event.detail.time));
  renderAt(0);
})();`

/** The stage behind every shot, drawn in CSS so the camera moves over it, never with it. */
const TEXTURE: Record<StageTexture, string> = {
  plain: '',
  grain:
    'background-image: radial-gradient(color-mix(in srgb, var(--ink) 7%, transparent) 0.6px, transparent 0.9px); background-size: 3px 3px;',
  paper:
    'background-image: radial-gradient(ellipse at 30% 20%, color-mix(in srgb, var(--raised) 70%, transparent), transparent 60%), radial-gradient(color-mix(in srgb, var(--ink) 5%, transparent) 0.6px, transparent 0.9px); background-size: 100% 100%, 4px 4px;',
  waves:
    'background-image: repeating-radial-gradient(circle at 18% 130%, transparent 0 46px, color-mix(in srgb, var(--ink) 6%, transparent) 46px 48px);',
  grid: 'background-image: linear-gradient(color-mix(in srgb, var(--ink) 5%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in srgb, var(--ink) 5%, transparent) 1px, transparent 1px); background-size: 64px 64px;',
}

const styleOf = (brand: Brand) => {
  const palette = paletteOf(brand)
  return `
@font-face { font-family: 'Hanken Grotesk'; src: url('fonts/HankenGrotesk-Variable.woff2') format('woff2'); font-weight: 100 900; }
@font-face { font-family: 'JetBrains Mono'; src: url('fonts/JetBrainsMono-Variable.woff2') format('woff2'); font-weight: 100 800; }
@font-face { font-family: 'Source Serif 4'; src: url('fonts/SourceSerif4-Variable.woff2') format('woff2'); font-weight: 200 900; }
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body { overflow: hidden; background: #111415; }
#root { position: relative; overflow: hidden; }
.chapter { position: absolute; inset: 0; background-color: var(--surface); ${TEXTURE[brand.texture]} }
${(['dark', 'light'] as const)
  .map(
    (mode) =>
      `.${mode} { ${Object.entries(palette[mode])
        .map(([role, hex]) => `--${role}: ${hex};`)
        .join(' ')} }`,
  )
  .join('\n')}
.camera { position: absolute; inset: 0; transform-origin: 0 0; }
.prim { position: absolute; }
.line { white-space: nowrap; line-height: 1.15; }
.fit { display: inline-block; }
.mask { display: inline-block; overflow: hidden; padding-bottom: 0.18em; margin-bottom: -0.18em; vertical-align: top; }
.word { display: inline-block; }
.edit { overflow: hidden; }
.scroll { overflow: hidden; }
.scroll img { display: block; width: 100%; height: auto; }
.edit-select, .edit-fill { position: absolute; inset: 0; opacity: 0; }
.edit-select { background: var(--accent); }
.edit-text { position: absolute; inset: 0; overflow-wrap: anywhere; }
.edit-caret { display: inline-block; width: 0.08em; height: 1em; margin-left: 2px; vertical-align: -0.12em; opacity: 0; }
.caret { display: inline-block; width: 0.06em; height: 0.95em; margin-left: 4px; vertical-align: -0.1em; background: var(--accent); }
.panel { background: var(--raised); border: 1.4px solid var(--outline); box-shadow: 0 18px 36px rgba(0, 0, 0, 0.32); }
.cursor { left: 0; top: 0; }
.check { border-radius: 50%; background: var(--accent); }
.check svg { display: block; }
.image { overflow: hidden; background: var(--raised); }
.image img { width: 100%; height: 100%; object-fit: cover; display: block; }
.window { box-shadow: 0 42px 90px rgba(0, 0, 0, 0.28), 0 6px 18px rgba(0, 0, 0, 0.14); border: 1px solid var(--outline); }
.window .bar { position: relative; display: flex; align-items: center; justify-content: center; background: var(--raised); border-bottom: 1px solid var(--outline); color: var(--muted); font-family: 'Hanken Grotesk', sans-serif; }
.window .dots { position: absolute; left: 0.9em; top: 50%; transform: translateY(-50%); display: flex; gap: 0.5em; }
.window .dots i { display: block; width: 0.75em; height: 0.75em; border-radius: 50%; background: color-mix(in srgb, var(--muted) 45%, transparent); }
.window .address { padding: 0.15em 2.4em; border-radius: 0.6em; background: var(--surface); }
.window.terminal .bar { background: #1B1D1E; color: #9BA29F; border-bottom-color: #2A3032; font-family: 'JetBrains Mono', monospace; }
.window .screen { overflow: hidden; }
`
}

export type Composition = { html: string; tracks: Track[]; texts: TextTrack[] }

/** The composition of a whole film. `scenes[i]` is what chapter i shows. */
export function composeFilm(
  timeline: Timeline,
  scenes: readonly Scene[],
  ratio: Ratio,
  brand: Brand = DEFAULT_BRAND,
): Composition {
  if (scenes.length !== timeline.chapters.length)
    throw new SceneCountError(timeline.chapters.length, scenes.length)
  const frame = DESIGN_FRAME[ratio]
  const tracks: Track[] = []
  const texts: TextTrack[] = []
  const chapters = timeline.chapters.map((chapter, i) => {
    const next = timeline.chapters[i + 1]
    const clipStart =
      chapter.transition === 'cut' ? chapter.start : chapter.start - TRANSITION_HALF_SECONDS
    const clipEnd =
      next && next.transition !== 'cut' ? chapter.end + TRANSITION_HALF_SECONDS : chapter.end
    const id = `c${i}`
    const intro = transitionTrack(id, chapter.transition, chapter.start, frame)
    if (intro) tracks.push(intro)
    const swaps = swapsOf(scenes[i].primitives)
    // An edit belongs to the screen state it was typed on: when that state swaps for the next,
    // the next still already shows the new text, so the edit goes on the same frame.
    const primitives = scenes[i].primitives.map((primitive, j) => {
      if (primitive.kind !== 'edit' || !primitive.box) return primitive
      const field = primitive.box
      const swappedAt = scenes[i].primitives.flatMap((image, k) =>
        swaps.out.has(k) &&
        image.kind === 'image' &&
        image.leave !== undefined &&
        image.leave > primitive.at &&
        field.x >= image.x &&
        field.y >= image.y &&
        field.x + field.width <= image.x + image.width &&
        field.y + field.height <= image.y + image.height
          ? [image.leave]
          : [],
      )[0]
      if (swappedAt === undefined || (primitive.leave ?? Infinity) <= swappedAt) return primitive
      swaps.out.add(j)
      return { ...primitive, leave: swappedAt }
    })
    const parts = primitives.map((primitive, j) => {
      const pid = `${id}p${j}`
      const start = chapter.start + primitive.at
      const built = build(primitive, pid, start, clipEnd, swaps.in.has(j))
      tracks.push(...built.tracks)
      texts.push(...built.texts)
      if (primitive.leave === undefined) return built.html
      const fade = swaps.out.has(j) ? FRAME_SECONDS : LEAVE_SECONDS
      tracks.push(fadeTrack(`${pid}l`, chapter.start + primitive.leave, fade, 1, 0))
      return `<div class="leave" id="${pid}l">${built.html}</div>`
    })
    // A shot left still after it settles keeps breathing, so no picture freezes on screen.
    const camera = driftOf(scenes[i], chapter.end - chapter.start, frame)
    if (camera.length > 0)
      tracks.push(cameraTrack(`${id}cam`, camera, chapter.start, clipEnd, frame))
    return `<div class="clip chapter ${scenes[i].background}" id="${id}" data-start="${round(clipStart)}" data-duration="${round(clipEnd - clipStart)}" data-track-index="${i}"><div class="camera" id="${id}cam">${parts.join('')}</div></div>`
  })
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=${frame.width}, height=${frame.height}" />
<style>${styleOf(brand)}
html, body, #root { width: ${frame.width}px; height: ${frame.height}px; }</style>
</head>
<body>
<div id="root" data-composition-id="main" data-no-timeline data-start="0" data-duration="${timeline.duration}" data-width="${frame.width}" data-height="${frame.height}">
${chapters.join('\n')}
</div>
<script type="application/json" id="film-spec">${scriptJson({ tracks, texts })}</script>
<script>${RUNTIME}</script>
</body>
</html>
`
  return { html, tracks, texts }
}
