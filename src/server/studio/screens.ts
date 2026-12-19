import { join } from 'node:path'

import type { StepContext } from 'loopzero-sdk/workflow'
import { z } from 'zod'

import { DESIGN_FRAME, type Ratio } from '../../shared/scene'
import {
  fillScreen,
  screenFileOf,
  screenSpecSchema,
  type BuiltScreen,
  type BuiltScreens,
  type ScreenSpec,
} from '../../shared/screen'
import { DEFAULT_BRAND, type Brand } from '../../shared/brand'
import type { VideoLanguage } from '../../shared/video'
import {
  drawScreen,
  screenBoxOf,
  screenLayoutOf,
  SCREEN_MIN_TEXT_PX,
  type DrawnScreen,
} from '../film/screen'
import type { VideoState } from '../pipeline/make-video'
import { videoDirOf } from '../video-files'
import { ratioOf } from './animatic'
import { MissingScriptError } from './art-direction'
import { asData, revisionNotes, type RunBot } from './stages'

/** The most screens one film rebuilds; each state of a place is one screen. */
export const MAX_SCREENS = 8
/** How many times the screen builder gets its screens back with what the drawing measured. */
export const SCREEN_FIXES = 1

export const SCREEN_TASK = (ratio: Ratio) => {
  const { width, height } = screenLayoutOf(ratio)
  return [
    "Rebuild the product's screens that the locked script and the shots show, as HTML and CSS. They are drawn to stills that the film shows in a window on its stage, and the motion designer types, points and underlines on top of them, with a camera that moves in on the detail a shot is about.",
    `- Each screen is laid out in a box of ${width} x ${height} css px exactly, the size of the app on ${ratio === '9:16' ? 'a phone, so build the phone version of the app' : 'a laptop'}. Nothing may spill out of it; there is no scrolling.`,
    '- One screen per state the film shows. A place seen before and after the change is two screens ("queue-before", "queue-after") with the same layout to the pixel, so the only thing that differs is the change. Reuse a screen when the film returns to the same state.',
    "- Faithful: only what the product does in the request. Never invent a feature, a menu or a setting it does not mention; when the real interface is unknown, build a plain, credible one in the product's own words.",
    '- Made-up data, the same throughout the film: the item, names and numbers the script uses, spelled the same on every screen.',
    '- The whole app, as dense as the real one: its frame (a top bar with the product name, a sidebar or tabs for its places), a heading for the place, and a full working area: tables of 6 to 12 rows, lists with times, owners, statuses and counts, side panels with details, small charts drawn in CSS or inline SVG. A screen that shows three rows in an empty page reads as a mock-up; a launch film shows a product people already use.',
    `- Real app type sizes: body 13 to 15 px, headings 18 to 28 px, the thing the shot is about 16 px or more, and nothing below ${SCREEN_MIN_TEXT_PX} px. The camera moves in on that thing, so it has to hold up when it fills a third of the frame.`,
    '- Every region looks lived in: secondary text in var(--muted), hairline dividers in var(--outline), panels in var(--raised), status chips, avatars as initials in circles, timestamps. No placeholder boxes, no lorem ipsum, no empty columns.',
    '- Colours only from the variables var(--surface), var(--raised), var(--outline), var(--ink), var(--muted), var(--accent), and type from var(--sans) and var(--mono). One accent at a time, on the thing that changes.',
    '- Markup and a <style> block only: no script, event handlers, images, links or url() to anything but data:. Draw icons as small inline <svg> or CSS shapes.',
    '- Every visible word is a placeholder such as {{inbox-title}}, and "texts" gives it in English (en-US) and Brazilian Portuguese (pt-BR). Leave room for the Portuguese, which runs about a fifth longer. Words that are in one language on purpose whatever the film (a card labelled en-US, a sample in English) get the same string in both.',
    '- A text the film also types or quotes elsewhere (the paragraph a person writes, a name) is one text, kept whole in one placeholder, so every place shows the same words in each language.',
    '- Put data-name on every element a shot points at: the field that is typed into, the button that is pressed, the item that changes, the result. Use the same data-name for the same element across the states of a place. A named element sits in the same place at the same size in both languages, because the cursor and the camera aim at one box: give buttons, fields and chips a fixed width that holds the longer language.',
    '- Leave empty the field that a shot types into, when the typing is the action; the motion designer types the text over it.',
    'Submit the screens with submit_screens: each has "name" (lowercase words joined by hyphens), "shows" (the place and its state), "html" and "texts".',
  ].join('\n')
}

const screensSchema = z.object({
  screens: z
    .array(screenSpecSchema)
    .min(1)
    .max(MAX_SCREENS)
    .superRefine((screens, ctx) => {
      const names = screens.map((s) => s.name)
      const repeated = names.filter((n, i) => names.indexOf(n) !== i)
      if (repeated.length > 0)
        ctx.addIssue({ code: 'custom', message: `screen names repeat: ${repeated.join(', ')}` })
    }),
})

/** Draws a screen in a page that runs no script; `drawScreen` in the app. */
export type DrawScreen = typeof drawScreen

type Drawn = { spec: ScreenSpec; english: DrawnScreen; problems: string[] }

/** How far, in film px, an element may sit apart between the two languages and still be one target. */
const SAME_SPOT_PX = 6

/**
 * The named elements that sit apart between the two drawings of a screen. Both films place their
 * cursor, typing and camera at the English boxes, so an element the Portuguese text moves or
 * resizes is missed in the Portuguese film.
 */
export function elementsThatMove(
  english: DrawnScreen['elements'],
  portuguese: DrawnScreen['elements'],
): string[] {
  const problems: string[] = []
  for (const [name, en] of Object.entries(english)) {
    const pt = portuguese[name]
    if (!pt) {
      problems.push(
        `"${name}" is drawn in English but not in Portuguese; name the same elements in both`,
      )
      continue
    }
    const apart = (['x', 'y', 'width', 'height'] as const).some(
      (side) => Math.abs(en[side] - pt[side]) > SAME_SPOT_PX,
    )
    if (apart)
      problems.push(
        `"${name}" is at x ${Math.round(en.x)}, ${Math.round(en.width)} px wide in English and x ${Math.round(pt.x)}, ${Math.round(pt.width)} px wide in Portuguese; give it a fixed size and place, so both languages put it in the same spot`,
      )
  }
  return problems
}

async function drawAll(
  specs: readonly ScreenSpec[],
  ratio: Ratio,
  background: 'dark' | 'light',
  root: string,
  draw: DrawScreen,
  brand: Brand,
): Promise<Drawn[]> {
  const drawn: Drawn[] = []
  for (const spec of specs) {
    const drawIn = (language: VideoLanguage) =>
      draw(
        { name: spec.name, html: fillScreen(spec, language) },
        ratio,
        background,
        join(root, screenFileOf(spec.name, language)),
        brand,
      )
    const [english, portuguese] = await Promise.all([drawIn('en-US'), drawIn('pt-BR')])
    const problems = [
      ...english.problems,
      ...portuguese.problems.map((p) => `in Portuguese, ${p}`),
      ...elementsThatMove(english.elements, portuguese.elements),
    ]
    drawn.push({ spec, english, problems })
  }
  return drawn
}

/**
 * Screen builder: rebuilds the screens the script shows as markup with made-up data, draws each
 * in both languages to `screen-<name>.png` and `screen-<name>--pt-br.png`, and returns where their
 * named elements land in the film. It sees what the drawing measured once and fixes it.
 */
export async function buildScreens(
  deps: { run: RunBot; drawScreen?: DrawScreen; videoDir?: string },
  state: VideoState,
  ctx: Pick<StepContext, 'signal'>,
): Promise<BuiltScreens> {
  const { request, script, artDirection } = state
  if (!script) throw new MissingScriptError(request.videoId, 'screen builder')
  const ratio = ratioOf(request.kind)
  const background = artDirection?.background ?? 'dark'
  const brand = artDirection?.brand ?? DEFAULT_BRAND
  const draw = deps.drawScreen ?? drawScreen
  const root = videoDirOf(request.videoId, deps.videoDir)
  const notes = revisionNotes(state, 'approve-storyboard')
  const previous = state.screens && 'screens' in state.screens ? state.screens.screens : undefined

  const ask = (fix?: Drawn[]) =>
    deps.run({
      handle: 'screen-builder',
      task: SCREEN_TASK(ratio),
      message: [
        `Kind of video: ${request.kind}`,
        `Product: ${request.productName}`,
        `Frame: ${ratio}, ${DESIGN_FRAME[ratio].width} x ${DESIGN_FRAME[ratio].height}`,
        `Background: ${background}`,
        '## The request as written',
        asData('request', request.brief),
        '## The script, with what each shot shows',
        asData(
          'shots',
          script.beats.map((beat, i) => ({
            shot: i,
            onScreen: beat.onScreen,
            voiceover: beat.voiceover['en-US'],
            focus: artDirection?.shots[i]?.focus,
          })),
        ),
        ...(notes && previous
          ? [
              '## The storyboard came back for revision',
              'Your last screens showed:',
              asData(
                'previous-screens',
                previous.map((s) => `${s.name}: ${s.shows}`),
              ),
              'Address every point about the screens; leave the rest to the other specialists:',
              asData('review-notes', notes),
            ]
          : []),
        ...(fix
          ? [
              '## Your screens were drawn and measured',
              asData(
                'your-screens',
                fix.map((d) => d.spec),
              ),
              'Fix every problem and keep what works:',
              asData(
                'problems',
                fix.flatMap((d) => d.problems.map((p) => `${d.spec.name}: ${p}`)),
              ),
            ]
          : []),
      ].join('\n\n'),
      schema: screensSchema,
      submitWith: 'submit_screens',
      signal: ctx.signal,
    })

  let drawn = await drawAll((await ask()).screens, ratio, background, root, draw, brand)
  for (let fix = 1; fix <= SCREEN_FIXES && drawn.some((d) => d.problems.length > 0); fix++)
    drawn = await drawAll((await ask(drawn)).screens, ratio, background, root, draw, brand)

  const screens: BuiltScreen[] = drawn.map(({ spec, english }) => ({
    name: spec.name,
    shows: spec.shows,
    file: screenFileOf(spec.name, 'en-US'),
    box: screenBoxOf(ratio),
    elements: english.elements,
    texts: spec.texts,
  }))
  return { stage: 'screens', built: true, screens }
}
