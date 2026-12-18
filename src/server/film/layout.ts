import { z } from 'zod'

import { DESIGN_FRAME, type Ratio } from '../../shared/scene'

/** One element on screen at a still, as the browser laid it out, in design px. */
export const placedSchema = z.object({
  id: z.string(),
  kind: z.enum(['text', 'panel', 'image', 'cursor', 'mark']),
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  text: z.string().optional(),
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
  return placed.some((b) => (b.kind === 'panel' || b.kind === 'image') && b.width >= safeWidth / 2)
}
