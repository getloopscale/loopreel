/** The storyboard uses stills for layout and every frame for product visibility. */
import type { Ratio } from '../../../shared/scene'
import { contactSheet, type Timeline } from '../../../shared/timeline'
import { productShareProblem } from '../../studio/director/floor'
import { layoutProblems, showsProduct } from './layout'
import { stillsAt } from './render'

/** A line narrowed below this to fit its width reads as squeezed. */
export const MIN_FIT_SCALE = 0.85

/** A still of the sheet, and whether it shows a screen of the product. */
export type SheetStill = {
  chapter: number
  title: string
  at: number
  file: string
  product: boolean
}
export type SheetProblem = { chapter: number; problem: string }

export async function contactSheetOf(
  dir: string,
  timeline: Timeline,
  ratio: Ratio,
): Promise<{ stills: SheetStill[]; problems: SheetProblem[]; productSeconds?: number[] }> {
  const marks = contactSheet(timeline)
  const { stills, fit, productSeconds } = await stillsAt(
    dir,
    marks.map((mark) => mark.at),
    // At the film's own size: at half of it, a reviewer misread 24 px screen text, seeing words
    // run together that were spaced on screen.
    { ratio, scale: 1, quality: 92, timeline },
  )
  const squeezed = fit
    .filter((line) => line.scale < MIN_FIT_SCALE)
    .map((line) => {
      const chapter = Number(/^c(\d+)p/.exec(line.id)?.[1])
      return {
        chapter,
        problem: `a line is narrowed to ${Math.round(line.scale * 100)}% of its width to fit; shorten it or give it more room`,
      }
    })
  const laidOut = marks.flatMap((mark, i) =>
    layoutProblems(stills[i].placed, ratio).map((problem) => ({ chapter: mark.chapter, problem })),
  )
  const sheetStills = marks.map((mark, i) => ({
    ...mark,
    file: stills[i].file,
    product: showsProduct(stills[i].placed, ratio),
  }))
  const share = productShareProblem(timeline, { stills: sheetStills, productSeconds })
  return {
    stills: sheetStills,
    productSeconds,
    problems: [...squeezed, ...laidOut, ...(share ? [share] : [])],
  }
}
