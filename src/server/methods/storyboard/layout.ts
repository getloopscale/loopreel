import { z } from 'zod'

import { DESIGN_FRAME, type Ratio } from '../../../shared/scene'

const boxShape = { x: z.number(), y: z.number(), width: z.number(), height: z.number() }

/**
 * One element on screen at a still, as the browser laid it out, in design px: its box in the
 * scene, as if the camera were wide, and `view`, where the camera shows it in the frame.
 */
export const placedSchema = z.object({
  id: z.string(),
  kind: z.enum(['text', 'panel', 'image', 'cursor', 'mark']),
  ...boxShape,
  view: z.object(boxShape).optional(),
  text: z.string().optional(),
  product: z.boolean().optional(),
  /** A field edited on camera whose typed text runs past it. */
  overflows: z.boolean().optional(),
})
export type Placed = z.infer<typeof placedSchema>

/** The margin every film keeps clear at its edges: a ninth of the short side, 120 px at 1080. */
export const safeMarginOf = (ratio: Ratio): number => {
  const { width, height } = DESIGN_FRAME[ratio]
  return Math.round(Math.min(width, height) / 9)
}

/** How far past the margin a text may reach before it reads as crossing it. */
const MARGIN_SLACK_PX = 8
/** Two texts overlap when they share more than this share of the smaller one. */
const OVERLAP_SHARE = 0.15
/**
 * A text at least this tall is set as words to read, not as a label or a typed value of the
 * screen, which the screen builder sets at 12 to 22 css px (up to about 30 px in the film).
 */
const CAPTION_MIN_HEIGHT_PX = 48
/** A screen of the product fills at least this share of the safe width, or the safe height. */
const SCREEN_WIDTH_SHARE = 0.75
const SCREEN_HEIGHT_SHARE = 0.65
/** A shot of words alone: its longest line spans this share of the safe width, or is this tall. */
const WORDS_WIDTH_SHARE = 0.5
const WORDS_MIN_HEIGHT_PX = 120

const area = (b: Placed) => b.width * b.height
function shared(a: Placed, b: Placed): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}
const quote = (b: Placed) => (b.text ? `"${b.text.slice(0, 40)}"` : b.id)

/**
 * What is wrong with the layout of one still, measured, not judged: texts on top of each other or
 * past the margin, a screen of the product too small to read, or a shot of words lost in an empty
 * frame. Each problem says what to change, for the motion designer to fix before anyone reviews it.
 */
export function layoutProblems(placed: readonly Placed[], ratio: Ratio): string[] {
  const { width, height } = DESIGN_FRAME[ratio]
  const margin = safeMarginOf(ratio)
  const safeWidth = width - 2 * margin
  const safeHeight = height - 2 * margin
  const texts = placed.filter((b) => b.kind === 'text')
  const screens = placed.filter((b) => b.kind === 'panel' || b.kind === 'image')
  const problems: string[] = []

  for (const edit of placed.filter((b) => b.overflows))
    problems.push(
      `${quote(edit)} runs past the field it is typed into; shorten it or edit a field with room for it`,
    )

  for (const t of texts) {
    const past = Math.max(
      margin - t.x,
      margin - t.y,
      t.x + t.width - (width - margin),
      t.y + t.height - (height - margin),
    )
    if (past > MARGIN_SLACK_PX)
      problems.push(
        `${quote(t)} reaches ${Math.round(past)} px past the ${margin} px margin; move it in or shorten it`,
      )
  }
  texts.forEach((a, i) =>
    texts.slice(i + 1).forEach((b) => {
      if (shared(a, b) > OVERLAP_SHARE * Math.min(area(a), area(b)))
        problems.push(`${quote(a)} and ${quote(b)} overlap; give each its own place`)
    }),
  )

  for (const t of texts.filter((b) => b.height >= CAPTION_MIN_HEIGHT_PX))
    if (placed.some((b) => b.kind === 'image' && shared(t, b) > OVERLAP_SHARE * area(t)))
      problems.push(
        `${quote(t)} covers the screen; set words this large on the stage, above or beside the window, never over what the screen shows`,
      )

  // What the camera shows: a text the frame cuts, a screen cut on one side with room on the other.
  const EDGE = 4
  for (const t of texts) {
    const v = t.view
    if (!v) continue
    const inside = v.x + v.width > 0 && v.x < width && v.y + v.height > 0 && v.y < height
    const whole =
      v.x >= -EDGE &&
      v.y >= -EDGE &&
      v.x + v.width <= width + EDGE &&
      v.y + v.height <= height + EDGE
    if (inside && !whole)
      problems.push(`the camera cuts ${quote(t)} at the frame edge; frame it whole or keep it out`)
  }
  for (const b of screens) {
    const v = b.view
    if (!v) continue
    const sides: string[] = []
    const cutLeft = v.x < -EDGE
    const cutRight = v.x + v.width > width + EDGE
    const cutTop = v.y < -EDGE
    const cutBottom = v.y + v.height > height + EDGE
    if (cutLeft !== cutRight) sides.push(cutLeft ? 'left' : 'right')
    if (cutTop !== cutBottom) sides.push(cutTop ? 'top' : 'bottom')
    if (sides.length > 0)
      problems.push(
        `the camera cuts the screen at the ${sides.join(' and ')} edge and leaves room on the other side; centre the move on what matters or zoom less`,
      )
  }

  const biggest = screens.reduce<Placed | undefined>(
    (best, b) => (best === undefined || area(b) > area(best) ? b : best),
    undefined,
  )
  if (biggest) {
    const wide = biggest.width / safeWidth
    const tall = biggest.height / safeHeight
    if (wide < SCREEN_WIDTH_SHARE && tall < SCREEN_HEIGHT_SHARE)
      problems.push(
        `the screen fills ${Math.round(wide * 100)}% of the safe width and ${Math.round(tall * 100)}% of its height; make it fill at least ${SCREEN_WIDTH_SHARE * 100}% of the width or ${SCREEN_HEIGHT_SHARE * 100}% of the height, with the content on it larger`,
      )
  } else if (texts.length > 0) {
    const longest = Math.max(...texts.map((t) => t.width)) / safeWidth
    const tallest = Math.max(...texts.map((t) => t.height))
    if (longest < WORDS_WIDTH_SHARE && tallest < WORDS_MIN_HEIGHT_PX)
      problems.push(
        `the words span ${Math.round(longest * 100)}% of the safe width in an otherwise empty frame; set the line larger (120 px or more) or show the product`,
      )
  } else {
    problems.push('the frame is empty when the shot has settled')
  }
  return problems
}

/** Whether a still shows the product: a screen at least half as wide as the safe area. */
export function showsProduct(placed: readonly Placed[], ratio: Ratio): boolean {
  const margin = safeMarginOf(ratio)
  const safeWidth = DESIGN_FRAME[ratio].width - 2 * margin
  const { width, height } = DESIGN_FRAME[ratio]
  return placed.some((b) => {
    if (!b.product) return false
    const view = b.view ?? b
    const visibleWidth = Math.min(width, view.x + view.width) - Math.max(0, view.x)
    const visibleHeight = Math.min(height, view.y + view.height) - Math.max(0, view.y)
    return visibleWidth >= safeWidth / 2 && visibleHeight > 0
  })
}
