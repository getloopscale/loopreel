import type { CameraMove, Scene } from '../../../shared/scene'
import {
  TRANSITION_HALF_SECONDS,
  timelineSchema,
  type Timeline,
  type Transition,
} from '../../../shared/timeline'

/** From the start of a chapter, and the end of its transition, to the first word. */
export const LEAD_SECONDS = 0.35
/** From the last word to the end of the chapter, so a line can land before the next one. */
export const TAIL_SECONDS = 0.6
/** No chapter is shorter than this, so even a short line leaves time to see the picture. */
export const MIN_CHAPTER_SECONDS = 2.4
/** The last picture holds this long after the voice ends, so the film does not stop on a word. */
export const END_HOLD_SECONDS = 1.6
/** How long a primitive takes to settle after it comes in. */
export const SETTLE_SECONDS = 0.8

/** One chapter to plan: its transition, its title and how long its line is spoken. */
export type PlannedChapter = {
  title: string
  transition: Transition
  spokenSeconds: number
  text: string
  /** How long the picture holds after the line, so the film reaches its length. */
  holdSeconds?: number
}

/** The longest a picture holds after its line: past it, a shot reads as stuck. */
export const HOLD_MAX_SECONDS = 4

const onFrame = (seconds: number, fps: number) => Math.ceil(seconds * fps - 1e-9) / fps

/**
 * The film's timing from the length of each spoken line: a chapter per line, its voice starting
 * after the transition and a short lead, and the chapter ending a tail after the voice, never
 * shorter than MIN_CHAPTER_SECONDS. Every boundary falls on a frame.
 */
export function chapterTimes(chapters: readonly PlannedChapter[], fps: number) {
  let start = 0
  return chapters.map((chapter, i) => {
    const voice = onFrame(start + (i > 0 ? TRANSITION_HALF_SECONDS : 0) + LEAD_SECONDS, fps)
    const last = i === chapters.length - 1
    const end = onFrame(
      Math.max(
        voice +
          chapter.spokenSeconds +
          TAIL_SECONDS +
          (chapter.holdSeconds ?? 0) +
          (last ? END_HOLD_SECONDS : 0),
        start + MIN_CHAPTER_SECONDS,
      ),
      fps,
    )
    const times = { start, voice, end }
    start = end
    return times
  })
}

/**
 * The chapters held long enough to bring the film to `targetSeconds`, the length the brief asks
 * for. The missing time goes to the shots by `weights` (the art director's `hold` of each shot),
 * evenly when none is marked, and never more than {@link HOLD_MAX_SECONDS} to one shot. A film
 * already that long is left as it is.
 */
export function fillToLength(
  chapters: readonly PlannedChapter[],
  weights: readonly number[],
  targetSeconds: number,
  fps: number,
): PlannedChapter[] {
  const length = chapterTimes(chapters, fps).at(-1)?.end ?? 0
  const missing = targetSeconds - length
  if (missing <= 0) return [...chapters]
  const marked = weights.reduce((sum, w) => sum + Math.max(0, w), 0)
  const share = (i: number) =>
    marked > 0 ? Math.max(0, weights[i] ?? 0) / marked : 1 / chapters.length
  return chapters.map((chapter, i) => ({
    ...chapter,
    holdSeconds: Math.min(HOLD_MAX_SECONDS, Math.round(missing * share(i) * fps) / fps),
  }))
}

/** When a primitive stops moving: a typed line when its last letter is in, a cursor after its press. */
export function doneAt(p: Scene['primitives'][number]): number {
  if (p.kind === 'typing' || p.kind === 'scroll') return p.at + p.duration
  if (p.kind === 'edit') return p.at + p.selectFor + p.duration
  if (p.kind === 'cursor') return Math.max(p.at + p.duration, p.clickAt ?? 0)
  return p.at
}

function settledAt(scene: Scene): number {
  return Math.max(
    0,
    ...scene.primitives.map((p) => doneAt(p) + SETTLE_SECONDS),
    ...(scene.camera ?? []).map((move) => move.at + move.duration + SETTLE_SECONDS),
  )
}

/**
 * The instant a chapter's picture is complete, for the still a gate judges: when its last
 * primitive has finished and settled, and never later than just before the chapter ends.
 */
export function markOf(scene: Scene, start: number, end: number): number {
  return Math.min(start + settledAt(scene), end - 0.1)
}

/** How long before the words leave their still is taken, so they are whole on it. */
const REVEAL_LEAD_SECONDS = 0.1

/**
 * The instant before the first text of a shot leaves, when its words and the wide screen are on
 * view, for a second still ahead of the close-up that follows. `undefined` when no text leaves.
 */
export function revealOf(scene: Scene, start: number, end: number): number | undefined {
  const leaves = scene.primitives
    .filter((p) => p.kind === 'words' || p.kind === 'label' || p.kind === 'typing')
    .flatMap((p) => (p.leave === undefined ? [] : [p.leave]))
  if (leaves.length === 0) return undefined
  const at = start + Math.min(...leaves) - REVEAL_LEAD_SECONDS
  return at > start && at < markOf(scene, start, end) ? at : undefined
}

/** A shot still for longer than this after it settles gets a slow push of the camera. */
export const DRIFT_AFTER_SECONDS = 2
/** How far the push goes, as a factor of the zoom the camera already has. */
export const DRIFT_ZOOM = 1.04
const ZOOM_MAX = 2.5

/**
 * The camera of a shot `length` seconds long, with a slow push in from the moment its picture
 * settles to its end when that leaves it still for more than {@link DRIFT_AFTER_SECONDS}: a held
 * picture keeps breathing instead of freezing. The push goes toward where the camera last framed.
 */
export function driftOf(
  scene: Scene,
  length: number,
  frame: { width: number; height: number },
): CameraMove[] {
  const camera = scene.camera ?? []
  const settled = settledAt(scene)
  if (length - settled <= DRIFT_AFTER_SECONDS) return [...camera]
  const last = camera.at(-1)
  const zoom = last?.zoom ?? 1
  return [
    ...camera,
    {
      at: settled,
      duration: length - settled,
      zoom: Math.min(ZOOM_MAX, zoom * DRIFT_ZOOM),
      x: last?.x ?? frame.width / 2,
      y: last?.y ?? frame.height / 2,
    },
  ]
}

/** The timeline of a film whose chapters show `scenes`, checked by the timeline's own rules. */
export function timelineOf(
  chapters: readonly PlannedChapter[],
  scenes: readonly Scene[],
  fps = 30,
): Timeline {
  if (scenes.length !== chapters.length)
    throw new RangeError(`${chapters.length} chapters but ${scenes.length} scenes`)
  const times = chapterTimes(chapters, fps)
  const duration = times.at(-1)?.end ?? 0
  return timelineSchema.parse({
    fps,
    duration,
    chapters: chapters.map((chapter, i) => ({
      title: chapter.title,
      start: times[i].start,
      end: times[i].end,
      transition: chapter.transition,
      mark: markOf(scenes[i], times[i].start, times[i].end),
      reveal: revealOf(scenes[i], times[i].start, times[i].end),
    })),
    takes: chapters.map((chapter, i) => ({
      start: times[i].voice,
      end: times[i].end,
      text: chapter.text,
    })),
    pronunciations: [],
  })
}
