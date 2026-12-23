import {
  DESIGN_FRAME,
  type CameraMove,
  type Primitive,
  type Ratio,
  type Scene,
} from '../../../shared/scene'
import type { Box } from '../../../shared/screen'
import type { LocalizedScreen } from './follow-elements'
import { placed } from './typing-fields'

/**
 * The share of the frame kept clear around a framed shot on each side: what the camera must show
 * sits inside it, so no title, label or panel edge is cut at the frame.
 */
export const FRAME_MARGIN = { x: 0.06, y: 0.08 } as const

/** How far in each kind of shot comes, before the elements it must show limit it. */
const SHOT_ZOOM = {
  medium: { least: 1.15, most: 1.4 },
  close: { least: 1.45, most: 1.9 },
  detail: { least: 1.9, most: 2.5 },
} as const

const MOST_ZOOM = 2.5

type Image = Extract<Primitive, { kind: 'image' }>
type Language = 'en-US' | 'pt-BR'

/** The named elements of the screens a scene places, in the film's frame, for one language. */
export function elementsInScene(
  scene: Scene,
  screens: readonly LocalizedScreen[],
  language: Language,
  at = 0,
): Map<string, Box> {
  const found = new Map<string, Box>()
  // A screen on screen when the move starts is the one the shot is about; others come after it.
  const images = scene.primitives
    .filter((p): p is Image => p.kind === 'image')
    .sort((a, b) => Number(!showsAt(a, at)) - Number(!showsAt(b, at)))
  for (const image of images) {
    const screen = screens.find((s) => s.file === image.asset)
    if (!screen) continue
    const elements =
      language === 'pt-BR' && screen.portugueseElements
        ? screen.portugueseElements
        : screen.elements
    for (const [name, box] of Object.entries(elements)) {
      if (!found.has(name))
        found.set(name, placed(box, { asset: screen.file, box: screen.box, elements }, image))
    }
  }
  return found
}

const showsAt = (p: { at: number; leave?: number }, t: number) =>
  t >= p.at && (p.leave === undefined || t < p.leave)

function union(boxes: readonly Box[]): Box {
  const left = Math.min(...boxes.map((b) => b.x))
  const top = Math.min(...boxes.map((b) => b.y))
  const right = Math.max(...boxes.map((b) => b.x + b.width))
  const bottom = Math.max(...boxes.map((b) => b.y + b.height))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/**
 * The camera that shows `boxes` whole: as close as the shot asks, never so close that they run
 * into the margin, and centred on them as far as the edges of the scene allow.
 */
export function frameBoxes(
  boxes: readonly Box[],
  frame: { width: number; height: number },
  shot: NonNullable<CameraMove['shot']> = 'close',
): { zoom: number; x: number; y: number } {
  const target = union(boxes)
  const fits = Math.min(
    (frame.width * (1 - 2 * FRAME_MARGIN.x)) / Math.max(1, target.width),
    (frame.height * (1 - 2 * FRAME_MARGIN.y)) / Math.max(1, target.height),
  )
  const zoom = Math.max(1, Math.min(MOST_ZOOM, SHOT_ZOOM[shot].most, fits))
  // The renderer holds the centre in so the scene's edges never show; doing it here keeps the
  // numbers a reviewer reads the ones the film shows.
  const hold = (centre: number, size: number) =>
    Math.min(size - size / (2 * zoom), Math.max(size / (2 * zoom), centre))
  return {
    // Rounded down: a zoom rounded up could push the elements into the margin.
    zoom: Math.floor(zoom * 100) / 100,
    x: Math.round(hold(target.x + target.width / 2, frame.width) * 10) / 10,
    y: Math.round(hold(target.y + target.height / 2, frame.height) * 10) / 10,
  }
}

/** The names a framed move asks for that no screen of its scene has. */
export function unknownFrameNames(
  move: Pick<CameraMove, 'at' | 'frame'>,
  scene: Scene,
  screens: readonly LocalizedScreen[],
): string[] {
  const known = elementsInScene(scene, screens, 'en-US', move.at)
  return (move.frame ?? []).filter((name) => !known.has(name))
}

/**
 * The scenes with every framed camera move aimed at its elements as one language draws them.
 * A move without `frame` keeps the point and zoom it was given.
 */
export function aimCamera(
  scenes: readonly Scene[],
  screens: readonly LocalizedScreen[],
  ratio: Ratio,
  language: Language,
): Scene[] {
  return scenes.map((scene) => {
    if (!scene.camera?.some((move) => move.frame)) return scene
    return {
      ...scene,
      camera: scene.camera.map((move) => {
        if (!move.frame) return move
        const elements = elementsInScene(scene, screens, language, move.at)
        const boxes = move.frame.flatMap((name) => elements.get(name) ?? [])
        if (boxes.length === 0) return move
        return { ...move, ...frameBoxes(boxes, DESIGN_FRAME[ratio], move.shot) }
      }),
    }
  })
}
