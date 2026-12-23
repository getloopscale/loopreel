import type { FieldStyle, Primitive, Scene } from '../../../shared/scene'
import type { Box } from '../../../shared/screen'

/** A screen as both films see it: its English still and where its named elements land in each language. */
export interface LocalizedScreen {
  readonly file: string
  readonly box: Box
  readonly elements: Readonly<Record<string, Box>>
  readonly portugueseElements?: Readonly<Record<string, Box>>
  readonly styles?: Readonly<Record<string, FieldStyle>>
}

/** How far outside an element a point may sit and still be on it: an underline sits just below. */
const ON_ELEMENT_PX = 14

type Point = { x: number; y: number }
/** One named element of a placed screen, in the film's frame, in English and in Portuguese. */
type Pair = { english: Box; portuguese: Box }

/** `box` as it lands when the screen drawn at `from` is placed at `to` instead. */
function placed(box: Box, from: Box, to: Box): Box {
  const sx = to.width / from.width
  const sy = to.height / from.height
  return {
    x: to.x + (box.x - from.x) * sx,
    y: to.y + (box.y - from.y) * sy,
    width: box.width * sx,
    height: box.height * sy,
  }
}

/** The named elements of every screen the scene places, paired across the two languages. */
function pairsOf(scene: Scene, screens: readonly LocalizedScreen[]): Pair[] {
  return scene.primitives.flatMap((primitive) => {
    if (primitive.kind !== 'image') return []
    const screen = screens.find((s) => s.file === primitive.asset)
    if (!screen?.portugueseElements) return []
    const at: Box = primitive
    return Object.entries(screen.elements).flatMap(([name, english]) => {
      const portuguese = screen.portugueseElements?.[name]
      return portuguese
        ? [
            {
              english: placed(english, screen.box, at),
              portuguese: placed(portuguese, screen.box, at),
            },
          ]
        : []
    })
  })
}

const near = (point: Point, box: Box) =>
  point.x >= box.x - ON_ELEMENT_PX &&
  point.x <= box.x + box.width + ON_ELEMENT_PX &&
  point.y >= box.y - ON_ELEMENT_PX &&
  point.y <= box.y + box.height + ON_ELEMENT_PX

const area = (box: Box) => box.width * box.height

/** The element a point sits on: the smallest one, when they nest. */
function elementUnder(point: Point, pairs: readonly Pair[]): Pair | undefined {
  return pairs
    .filter((pair) => near(point, pair.english))
    .sort((a, b) => area(a.english) - area(b.english))[0]
}

/** The same spot of the element in Portuguese: as far along it, in proportion, as in English. */
function across(point: Point, pair: Pair): Point {
  const { english: en, portuguese: pt } = pair
  const along = (value: number, start: number, length: number, to: number, toLength: number) =>
    length > 0 ? to + ((value - start) * toLength) / length : to + (value - start)
  return {
    x: along(point.x, en.x, en.width, pt.x, pt.width),
    y: along(point.y, en.y, en.height, pt.y, pt.height),
  }
}

/**
 * `point` moved to where its element sits in Portuguese, or kept when it sits on no element.
 * Rounded to a tenth of a pixel, the precision the scenes are written in.
 */
function follow(point: Point, pairs: readonly Pair[]): Point {
  const pair = elementUnder(point, pairs)
  if (!pair) return point
  const moved = across(point, pair)
  return { x: Math.round(moved.x * 10) / 10, y: Math.round(moved.y * 10) / 10 }
}

const inside = (point: Point, box: Box) =>
  point.x >= box.x &&
  point.x <= box.x + box.width &&
  point.y >= box.y &&
  point.y <= box.y + box.height

const centreOf = (box: Box): Point => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })

/**
 * The centre of a shot moved as far as the element it is centred in moves in Portuguese. A shot
 * frames a region, not a spot of a text: taking it along a sentence that grows, as a cursor is,
 * slid one Portuguese close-up 219 px right, off the start of the field it was meant to show.
 * A centre outside every element stays where it is.
 */
function followCentre(point: Point, pairs: readonly Pair[]): Point {
  const pair = pairs
    .filter((p) => inside(point, p.english))
    .sort((a, b) => area(a.english) - area(b.english))[0]
  if (!pair) return point
  const en = centreOf(pair.english)
  const pt = centreOf(pair.portuguese)
  return {
    x: Math.round((point.x + pt.x - en.x) * 10) / 10,
    y: Math.round((point.y + pt.y - en.y) * 10) / 10,
  }
}

function followPrimitive(primitive: Primitive, pairs: readonly Pair[]): Primitive {
  switch (primitive.kind) {
    case 'cursor':
      return { ...primitive, from: follow(primitive.from, pairs), to: follow(primitive.to, pairs) }
    case 'pencil': {
      // The underline keeps its span of the element: both ends follow, so it stretches with it.
      const start = { x: primitive.x, y: primitive.y }
      const end = { x: primitive.x + primitive.width, y: primitive.y }
      const pair = elementUnder(start, pairs) ?? elementUnder(end, pairs)
      if (!pair) return primitive
      const from = across(start, pair)
      const to = across(end, pair)
      const round = (n: number) => Math.round(n * 10) / 10
      return { ...primitive, x: round(from.x), y: round(from.y), width: round(to.x - from.x) }
    }
    case 'typing':
    case 'words':
    case 'label': {
      // A line on an element gets the room the element has in Portuguese, so a longer Portuguese
      // text is not squeezed into the English width.
      const point = { x: primitive.x, y: primitive.y }
      const pair = elementUnder(point, pairs)
      const moved = { ...primitive, ...follow(point, pairs) }
      if (!pair || primitive.maxWidth === undefined || pair.english.width <= 0) return moved
      const maxWidth = (primitive.maxWidth * pair.portuguese.width) / pair.english.width
      return { ...moved, maxWidth: Math.round(maxWidth * 10) / 10 }
    }
    case 'check':
      return { ...primitive, ...follow({ x: primitive.x, y: primitive.y }, pairs) }
    case 'panel':
    case 'image':
    // An edit names its field and a scroll its list: each language places them on its screen.
    case 'edit':
    case 'scroll':
      return primitive
  }
}

/**
 * The scenes of the Portuguese film, aimed at the Portuguese screens. The motion designer places
 * the cursor, the typing, the underlines, the checks and the camera on the English stills; a
 * Portuguese text that runs longer moves its element, so every point that sits on a named element
 * moves with it, to the same spot of that element in Portuguese. Points on no element, panels and
 * images stay where they are.
 */
export function followElements(
  scenes: readonly Scene[],
  screens: readonly LocalizedScreen[],
): Scene[] {
  return scenes.map((scene) => {
    const pairs = pairsOf(scene, screens)
    if (pairs.length === 0) return scene
    return {
      ...scene,
      primitives: scene.primitives.map((primitive) => followPrimitive(primitive, pairs)),
      ...(scene.camera
        ? { camera: scene.camera.map((move) => ({ ...move, ...followCentre(move, pairs) })) }
        : {}),
    }
  })
}
