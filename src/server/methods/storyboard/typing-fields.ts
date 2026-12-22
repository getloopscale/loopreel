/**
 * Where typed text lands on a rebuilt screen. A line typed over a screen of the product fills one
 * of its fields, so it must sit inside a named element at no more than the element's height, and
 * leave before another screen comes in over it. Both failures read as text on text in the film,
 * and no still alone shows the cause.
 */
import type { Primitive } from '../../../shared/scene'
import type { Box } from '../../../shared/screen'

/** A rebuilt screen as the motion designer may place it: its still and where its elements land. */
export type PlacedScreen = { asset: string; box: Box; elements: Record<string, Box> }

type Image = Extract<Primitive, { kind: 'image' }>
type Text = Extract<Primitive, { kind: 'typing' | 'label' }>

/** How far, in film px, a line may run past the edge of its field and still read as in it. */
const SLACK_PX = 8

/**
 * Where an element of `screen` lands in the film when `image` shows it: the image is the screen's
 * still in its own box, scaled by its first framing around the framing's focus point.
 */
export function placed(element: Box, screen: PlacedScreen, image: Image): Box {
  const { zoom, focusX, focusY } = image.from
  const along = (u: number, focus: number) => focus + (u - focus) * zoom
  const u = (element.x - screen.box.x) / screen.box.width
  const v = (element.y - screen.box.y) / screen.box.height
  return {
    x: image.x + image.width * along(u, focusX),
    y: image.y + image.height * along(v, focusY),
    width: (element.width / screen.box.width) * image.width * zoom,
    height: (element.height / screen.box.height) * image.height * zoom,
  }
}

const contains = (
  box: { x: number; y: number; width: number; height: number },
  x: number,
  y: number,
) => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height

const onScreenAt = (p: { at: number; leave?: number }, t: number) =>
  t >= p.at && (p.leave === undefined || t < p.leave)

const describe = (name: string, box: Box) =>
  `"${name}" at x ${Math.round(box.x)}, y ${Math.round(box.y)}, ${Math.round(box.width)} x ${Math.round(box.height)}`

/**
 * The typed and still lines of a scene that miss their field or outlive their screen, each named
 * by its primitive index. An image whose framing moves while the chapter plays is skipped: where
 * its fields are depends on the moment.
 */
export function typingOffField(
  primitives: readonly Primitive[],
  screens: readonly PlacedScreen[],
): { primitive: number; problem: string }[] {
  const screenOf = (asset: string) => screens.find((screen) => screen.asset === asset)
  const images = primitives.flatMap((p, i) =>
    p.kind === 'image' && screenOf(p.asset) ? [{ image: p, index: i }] : [],
  )
  const problems: { primitive: number; problem: string }[] = []
  primitives.forEach((p, i) => {
    if (p.kind !== 'typing' && p.kind !== 'label') return
    const text: Text = p
    const under = images.find(
      ({ image }) => onScreenAt(image, text.at) && contains(image, text.x, text.y),
    )
    if (!under) return
    const screen = screenOf(under.image.asset)
    const framed =
      JSON.stringify(under.image.to ?? under.image.from) === JSON.stringify(under.image.from)
    if (screen && framed && text.kind === 'typing') {
      const fields = Object.entries(screen.elements).map(([name, box]) => ({
        name,
        box: placed(box, screen, under.image),
      }))
      const field = fields.find(
        ({ box }) =>
          text.x >= box.x - SLACK_PX &&
          text.x <= box.x + box.width &&
          text.y >= box.y - SLACK_PX &&
          text.y + text.size <= box.y + box.height + SLACK_PX,
      )
      if (!field) {
        const nearest = [...fields].sort(
          (a, b) =>
            Math.hypot(a.box.x - text.x, a.box.y - text.y) -
            Math.hypot(b.box.x - text.x, b.box.y - text.y),
        )[0]
        problems.push({
          primitive: i,
          problem: `typing "${text.text}" sits over ${under.image.asset} but inside none of its named elements; put it inside the field it fills${nearest ? `, such as ${describe(nearest.name, nearest.box)}` : ''}, set no taller than the field`,
        })
      } else if (text.size > field.box.height) {
        problems.push({
          primitive: i,
          problem: `typing "${text.text}" is set at ${text.size} px in "${field.name}", which is ${Math.round(field.box.height)} px tall; set it no taller than the field`,
        })
      }
    }
    const over = images.find(
      ({ image, index }) =>
        index !== under.index &&
        image.at > text.at &&
        onScreenAt(text, image.at) &&
        contains(image, text.x, text.y),
    )
    if (over)
      problems.push({
        primitive: i,
        problem: `${text.kind} "${text.text}" is still on screen when ${over.image.asset} comes in over it at ${over.image.at.toFixed(2)} s; give it a leave at ${over.image.at.toFixed(2)} s or before`,
      })
  })
  return problems
}
