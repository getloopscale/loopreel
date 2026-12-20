import { rm } from 'node:fs/promises'
import { DEFAULT_BRAND } from '../../shared/brand'
import { join, relative } from 'node:path'

import type { StepContext } from 'loopzero-sdk/workflow'
import { z } from 'zod'

import {
  cameraMoveSchema,
  DESIGN_FRAME,
  primitiveSchema,
  type Primitive,
  type Ratio,
  type Scene,
} from '../../shared/scene'
import type { Timeline } from '../../shared/timeline'
import {
  formatOf,
  narrationOf,
  VIDEO_LANGUAGES,
  type VideoLanguage,
  type VideoRequest,
} from '../../shared/video'
import { cameraAt, composeFilm } from '../film/compose'
import { chapterTimes, fillToLength, timelineOf, type PlannedChapter } from '../film/plan'
import { writeComposition } from '../film/render'
import { keepsScreenWords, localizedAsset, screenQuoteOf } from '../../shared/screen'
import { contactSheetOf, type SheetProblem } from '../film/sheet'
import type { Animatic, FilmPlan, VideoState } from '../pipeline/make-video'
import { videoDirOf } from '../video-files'
import { MissingScriptError } from './art-direction'
import { asData, notesInForce, type RunBot } from './stages'
import { CLOSE_UP_SECONDS } from './narration'
import { followElements } from './follow-elements'
import { placeEdits, unknownEditFields } from './edit-fields'
import { placeScrolls, unknownScrolls, type ScrollingScreen } from './scroll-lists'
import { aimCamera, unknownFrameNames } from './frame-camera'
import { CLOSE_UP_FRAMING, judgedBy } from './team'
import { type PlacedScreen, typingOffField } from './typing-fields'

/** The film's frame: vertical for a short, wide for the others. */
/** The frame of a requested film: 9:16 for a vertical one, 16:9 for a landscape one. */
export const ratioOf = (request: Pick<VideoRequest, 'kind' | 'format'>): Ratio =>
  formatOf(request) === 'vertical' ? '9:16' : '16:9'

/** The frames per second every LoopReel film runs at. */
export const FILM_FPS = 30

/** The narration or the art direction is missing: the stages ran out of order. */
export class MissingStoryboardPartError extends Error {
  constructor(videoId: string, part: string) {
    super(`video ${videoId} reached the animatic without ${part}`)
    this.name = 'MissingStoryboardPartError'
  }
}

/** The contact sheet of one composition: a still per chapter and what is measured wrong in it. */
export type SheetOf = typeof contactSheetOf

/** How many times the motion designer gets its scenes back with the layout check's problems. */
export const LAYOUT_FIXES = 2

const TEXT_KINDS = new Set(['words', 'typing', 'label'])
type TextPrimitive = Extract<Primitive, { kind: 'words' | 'typing' | 'label' }>
const isText = (p: Primitive): p is TextPrimitive => TEXT_KINDS.has(p.kind)

/**
 * The smallest text a film may set, in design px. A vertical film is watched on a phone, so its
 * floor is higher; the motion designer is asked for 40 px and up, and this only refuses what no
 * viewer could read.
 */
export const minTextPx = (ratio: Ratio): number => (ratio === '9:16' ? 44 : 32)

/**
 * A camera move as the motion designer gives it: the elements the shot must show (`frame`), which
 * the engine aims at, or a point and a zoom of its own.
 */
const aimedMoveSchema = cameraMoveSchema
  .partial({ zoom: true, x: true, y: true })
  .refine(
    (m) =>
      m.frame !== undefined || (m.zoom !== undefined && m.x !== undefined && m.y !== undefined),
    {
      message:
        'a camera move gives "frame", the elements the shot must show, or "zoom", "x" and "y"',
    },
  )
type AimedMove = z.infer<typeof aimedMoveSchema>

/** The moves of a scene, in order, each after the one before has ended. */
const aimedCameraSchema = z
  .array(aimedMoveSchema)
  .max(4)
  .refine(
    (moves) =>
      moves.every(
        (m, i) => i === 0 || m.at >= (moves[i - 1]?.at ?? 0) + (moves[i - 1]?.duration ?? 0),
      ),
    { message: 'camera moves run in order, each after the one before has ended' },
  )
  .optional()

/**
 * The scenes the motion designer submitted, as the film plays them: a framed move starts at the
 * wide shot and is aimed at its elements as the English stills draw them.
 */
function scenesOf(
  submitted: readonly { camera?: AimedMove[]; primitives: Primitive[] }[],
  background: Scene['background'],
  screens: readonly ScrollingScreen[],
  ratio: Ratio,
): Scene[] {
  const { width, height } = DESIGN_FRAME[ratio]
  const scenes: Scene[] = submitted.map((scene) => ({
    background,
    primitives: scene.primitives,
    ...(scene.camera
      ? { camera: scene.camera.map((move) => ({ zoom: 1, x: width / 2, y: height / 2, ...move })) }
      : {}),
  }))
  return placeScrolls(
    placeEdits(aimCamera(scenes, screens, ratio, 'en-US'), screens, 'en-US'),
    screens,
    'en-US',
  )
}

/**
 * The panels that sit wholly inside a product screen while it shows: a mask that hides part of
 * the screen or fakes a state the screens already draw. Each by its index, with the screen's asset.
 */
function panelsOverScreens(
  primitives: readonly Primitive[],
  screens: readonly { file: string }[],
): { panel: number; asset: string }[] {
  const shows = (p: { at: number; leave?: number }) => [p.at, p.leave ?? Infinity] as const
  const found: { panel: number; asset: string }[] = []
  primitives.forEach((panel, i) => {
    if (panel.kind !== 'panel') return
    const [from, to] = shows(panel)
    const under = primitives.find((image) => {
      if (image.kind !== 'image' || !screens.some((s) => s.file === image.asset)) return false
      const [start, end] = shows(image)
      const together = from < end && start < to
      const inside =
        panel.x >= image.x &&
        panel.y >= image.y &&
        panel.x + panel.width <= image.x + image.width &&
        panel.y + panel.height <= image.y + image.height
      return together && inside
    })
    if (under?.kind === 'image') found.push({ panel: i, asset: under.asset })
  })
  return found
}

/** The latest instant, from the chapter's start, a primitive still moves. */
function lastMoveOf(p: Primitive): number {
  const ends = [p.at, p.leave ?? 0]
  if (p.kind === 'typing' || p.kind === 'cursor') ends.push(p.at + p.duration)
  if (p.kind === 'edit') ends.push(p.at + p.selectFor + p.duration)
  if (p.kind === 'scroll') ends.push(p.at + p.duration)
  if (p.kind === 'cursor' && p.clickAt !== undefined) ends.push(p.clickAt)
  return Math.max(...ends)
}

/**
 * What the motion designer submits: one scene per shot. Every move ends before the shortest
 * version of its chapter does, in any language, every image is a still the video has, and
 * everything starts inside the frame.
 */
export function motionSchema(
  limits: readonly number[],
  assets: readonly string[],
  ratio: Ratio,
  screens: readonly (PlacedScreen & {
    name?: string
    scrolls?: ScrollingScreen['scrolls']
  })[] = [],
) {
  const frame = DESIGN_FRAME[ratio]
  const localized: ScrollingScreen[] = screens.map(({ asset, box, elements, name, scrolls }) => ({
    file: asset,
    box,
    elements,
    name: name ?? asset,
    ...(scrolls ? { scrolls } : {}),
  }))
  return z
    .object({
      scenes: z.array(
        z.object({
          camera: aimedCameraSchema,
          primitives: z.array(primitiveSchema).min(1).max(24),
        }),
      ),
    })
    .superRefine(({ scenes }, ctx) => {
      if (scenes.length !== limits.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['scenes'],
          message: `the film has ${limits.length} shots; give exactly one scene per shot`,
        })
        return
      }
      scenes.forEach((scene, i) =>
        typingOffField(scene.primitives, screens).forEach(({ primitive, problem }) =>
          ctx.addIssue({
            code: 'custom',
            path: ['scenes', i, 'primitives', primitive],
            message: `scene ${i} primitive ${primitive}: ${problem}`,
          }),
        ),
      )
      scenes.forEach((scene, i) =>
        panelsOverScreens(scene.primitives, localized).forEach(({ panel, asset }) =>
          ctx.addIssue({
            code: 'custom',
            path: ['scenes', i, 'primitives', panel],
            message: `scene ${i} primitive ${panel} lays a panel over the screen "${asset}"; a panel never hides or fakes part of a product screen. To show the screen change, place the still of the state that shows it in the same box at the instant of the change`,
          }),
        ),
      )
      scenes.forEach((scene, i) =>
        unknownScrolls({ background: 'dark', primitives: scene.primitives }, localized).forEach(
          (what) =>
            ctx.addIssue({
              code: 'custom',
              path: ['scenes', i, 'primitives'],
              message: `scene ${i} scrolls to ${what}, which no screen placed in the scene can scroll; scroll a list marked as scrolling under that screen's "scrolls", to a row listed under its "elements"`,
            }),
        ),
      )
      scenes.forEach((scene, i) =>
        unknownEditFields({ background: 'dark', primitives: scene.primitives }, localized).forEach(
          (field) =>
            ctx.addIssue({
              code: 'custom',
              path: ['scenes', i, 'primitives'],
              message: `scene ${i} edits the field "${field}", which no screen placed in the scene names; edit a field listed under that screen's "elements"`,
            }),
        ),
      )
      scenes.forEach((scene, i) =>
        (scene.camera ?? []).forEach((move, j) => {
          const unknown = unknownFrameNames(
            move,
            { background: 'dark', primitives: scene.primitives },
            localized,
          )
          if (unknown.length > 0)
            ctx.addIssue({
              code: 'custom',
              path: ['scenes', i, 'camera', j, 'frame'],
              message: `scene ${i} camera move ${j} frames ${unknown.map((n) => `"${n}"`).join(', ')}, which no screen placed in the scene names; frame elements listed under that screen's "elements"`,
            })
          if (move.at + move.duration > limits[i])
            ctx.addIssue({
              code: 'custom',
              path: ['scenes', i, 'camera', j],
              message: `scene ${i} camera move ${j} still moves at ${(move.at + move.duration).toFixed(2)} s; it must settle by ${limits[i].toFixed(2)} s`,
            })
        }),
      )
      scenes.forEach((scene, i) =>
        scene.primitives.forEach((p, j) => {
          const path = ['scenes', i, 'primitives', j]
          const issue = (message: string) => ctx.addIssue({ code: 'custom', path, message })
          const last = lastMoveOf(p)
          if (last > limits[i])
            issue(
              `scene ${i} primitive ${j} still moves at ${last.toFixed(2)} s, but the chapter can be as short as ${(limits[i] + 0.3).toFixed(2)} s; everything must be in by ${limits[i].toFixed(2)} s`,
            )
          if (isText(p)) {
            // A line is read at the size it shows: a camera in close on a screen enlarges it.
            // A framed move is judged where the engine will aim it.
            const [aimed] = scenesOf([scene], 'dark', localized, ratio)
            const zoom = cameraAt(aimed?.camera ?? [], last, frame).zoom
            const seen = p.size * zoom
            if (seen < minTextPx(ratio))
              issue(
                zoom > 1
                  ? `scene ${i} primitive ${j} sets "${p.text}" at ${p.size} px, seen at ${Math.round(seen)} px with the camera at ${zoom}x, too small to read; text in a ${ratio} film is at least ${minTextPx(ratio)} px as seen`
                  : `scene ${i} primitive ${j} sets "${p.text}" at ${p.size} px, too small to read; text in a ${ratio} film is at least ${minTextPx(ratio)} px`,
              )
          }
          if (p.kind === 'image' && !assets.includes(p.asset))
            issue(
              `scene ${i} primitive ${j} shows "${p.asset}", which is not a still of this video${assets.length ? `; use one of ${assets.join(', ')}` : '; it has none'}`,
            )
          if (p.kind === 'edit' || p.kind === 'scroll') return
          const x = 'x' in p ? p.x : p.from.x
          const y = 'y' in p ? p.y : p.from.y
          if (x < 0 || x > frame.width || y < 0 || y > frame.height)
            issue(
              `scene ${i} primitive ${j} starts at (${x}, ${y}), outside the ${frame.width} x ${frame.height} frame`,
            )
        }),
      )
    })
}

/** The texts of the scenes, in order, for the translation to fill in. */
/** A primitive whose text the viewer reads, and so is translated: a line, or a field edited on camera. */
const isTranslated = (p: Primitive): p is TextPrimitive | Extract<Primitive, { kind: 'edit' }> =>
  isText(p) || p.kind === 'edit'

const textsOf = (scenes: readonly Scene[]) =>
  scenes.map((scene) => scene.primitives.filter(isTranslated).map((p) => p.text))

/** The same scenes with their texts replaced, in order. */
export function withTexts(
  scenes: readonly Scene[],
  texts: readonly (readonly string[])[],
): Scene[] {
  return scenes.map((scene, i) => {
    let k = 0
    return {
      ...scene,
      primitives: scene.primitives.map((p) =>
        isTranslated(p) ? { ...p, text: texts[i]?.[k++] ?? p.text } : p,
      ),
    }
  })
}

/**
 * Puts the script's own line back wherever a scene shows the shot's line word for word. The
 * script was approved in both languages, and a translation of the English text would show a
 * different Portuguese sentence from the one approved.
 */
export function withLockedLines(
  english: readonly Scene[],
  translated: readonly Scene[],
  lines: readonly { 'en-US': string; 'pt-BR': string }[],
): Scene[] {
  return translated.map((scene, i) => {
    const line = lines[i]
    const source = english[i]?.primitives ?? []
    return {
      ...scene,
      primitives: scene.primitives.map((p, k) => {
        const original = source[k]
        return line &&
          isText(p) &&
          original &&
          isText(original) &&
          original.text.trim() === line['en-US'].trim()
          ? { ...p, text: line['pt-BR'] }
          : p
      }),
    }
  })
}

/** What the translation submits: the same number of texts in every scene, in order. */
export function translationSchema(
  scenes: readonly Scene[],
  screenTexts: readonly { 'en-US': string; 'pt-BR': string }[] = [],
) {
  const english = textsOf(scenes)
  const expected = english.map((texts) => texts.length)
  return z
    .object({ texts: z.array(z.array(z.string().trim().min(1).max(160))) })
    .superRefine(({ texts }, ctx) => {
      if (texts.length !== expected.length)
        ctx.addIssue({
          code: 'custom',
          path: ['texts'],
          message: `there are ${expected.length} scenes; give the texts of each`,
        })
      texts.forEach((scene, i) => {
        if (scene.length !== expected[i])
          ctx.addIssue({
            code: 'custom',
            path: ['texts', i],
            message: `scene ${i} has ${expected[i]} texts, not ${scene.length}`,
          })
        scene.forEach((portuguese, k) => {
          const quote = screenQuoteOf(english[i]?.[k] ?? '', screenTexts)
          if (quote && !keepsScreenWords(portuguese, quote))
            ctx.addIssue({
              code: 'custom',
              path: ['texts', i, k],
              message: `scene ${i} text ${k} repeats words a screen shows; use the screen's Portuguese ${quote.whole ? 'exactly' : 'for the same piece'}: "${quote.portuguese}"`,
            })
        })
      })
    })
}

const MOTION_TASK = (ratio: Ratio) => {
  const { width, height } = DESIGN_FRAME[ratio]
  const margin = Math.round(Math.min(width, height) / 9)
  return [
    `Compose the picture of every shot of the film, as data. The frame is ${width} x ${height} (x to the right, y down, from the top left), and times are seconds from the start of the shot.`,
    'Each scene is a list of primitives, drawn in order (a later one sits on top). Each comes in at "at" and may leave at "leave".',
    '- "words": a line that comes in word by word. "label": a still line that rises in. "typing": a line typed out over "duration", with a caret. Text has "text", "x", "y" (the top of the line; the line is 1.15 times "size" tall, and "x" is its left edge for align "start"), "size" in px, "font" ("sans", "mono" or "serif"), "weight" (400, 500 or 600), "color", "align" and an optional "maxWidth".',
    '- "panel": a raised card ("x", "y", "width", "height", "radius") that holds what sits on it.',
    '- "cursor": a pointer from "from" to "to" over "duration", pressing at "clickAt". "pencil": a hand-drawn underline ("x", "y", "width"). "check": a tick in a circle ("x", "y", "size").',
    '- "image": a still of this video in a box ("asset", "x", "y", "width", "height"), reframed from "from" to "to" ({ "zoom", "focusX", "focusY" }). An object still is 1100 x 1240, so give its box that shape.',
    'The screens of the product were rebuilt and drawn as stills, listed under "screens" with their box and where each named element lands. Show the product through them:',
    '- Place a screen as an "image" at exactly its box, in its window: "chrome" "browser" for a web app, with "title" its address (such as app.acme.io/queue), "app" for a desktop app, with "title" its name, "terminal" for a command line, with "title" the shell; the bar is drawn above the box and the stage shows around the window. Then the element coordinates hold: point the cursor at the centre of a button, underline under an element, put the check beside the result. Write on a screen only what the screen leaves empty for the action, and give every line laid over a screen a "leave" no later than the moment the next screen comes in over it.',
    '- To scroll a list of a screen, use "scroll" ({ "kind": "scroll", "list", "to", "at", "duration" }): "list" is one of the screen\'s "scrolls" and "to" the row the viewer must reach. The rows move up inside the list over "duration" (0.8 to 1.6 s) until that row rests near its top, while the header and the rest of the screen hold still. Scroll before the click on a row the first view does not show, and then hold for the viewer to read it.',
    '- To show a field of a screen being edited, use "edit" ({ "kind": "edit", "field", "text", "at", "selectFor", "duration" }): "field" names the element of a placed screen, its current text shows selected for "selectFor" seconds (0.4 to 1), then "text" is typed in its place over "duration" in the field\'s own type, size and colours, and the caret stays after the last character. The engine places it on the field in each language, so it never spills out, overlaps the old text or loses contrast. Hold the finished line at least 1.5 s before the shot moves on.',
    '- To type into a field with no text to replace, keep the line inside the field box: "size" at most the height of the field divided by 1.6, "y" at the top of the field plus half of (its height minus 1.15 times "size"), and "x" 24 px in from its left edge. A line outside every field, or taller than its field, comes back to you.',
    '- To show a change, cut or let one screen state leave at the instant the next comes in at the same box, so only the change moves: the engine swaps them on one frame. Pick the screen whose state matches the moment of the shot, and never lay a panel over a screen to hide or reveal part of it.',
    '- The screens are as dense as the real app, with small type. Show a screen wide for a moment so the viewer takes in the product, then move the camera in on the element the shot is about. A scene may have "camera", a list of moves { "at", "duration", "frame", "shot" }: "frame" names the elements of a placed screen the viewer must read whole (the field with its label, the title with its description, the button the pointer aims at), and "shot" says how close to come ("medium", "close" or "detail"). The engine works out the zoom and the centre that show those elements whole with a clear margin, in each language, so name every element the moment needs rather than one point of it. A move may give "zoom" (1 to 2.5), "x" and "y" instead, for a point no element names. Everything laid over a screen moves with the camera, so keep using the element coordinates. Push in on the field before typing, on the button before the press, on the result after it lands (over 0.8 to 1.5 s), at most two moves in a shot, and never while the viewer is reading. Vary the shots across the film: a wide look at the product, then medium, close and detail shots, never the same framing three shots in a row.',
    '- "image" reframing ("from"/"to") is for an object still; move the camera for a screen.',
    '- Draw a screen with panels and labels only when no built screen shows that place.',
    '- "color" is a role, never a hex: "ink" (text), "muted" (secondary text), "accent" (the one thing to see), "surface", "raised", "outline".',
    'How a good frame looks:',
    '- A line of words that stands alone in the frame (a title card, the closing line) is set in "serif", weight 400, in sentence case, large and calm. Everything on or about a screen of the product stays "sans", and code or commands "mono".',
    "- One idea per shot, landing on the shot's focus. A standalone line of words has 2 to 7 words and is never the voice-over; text the person types on a screen can be longer.",
    `- The subject fills the frame. Keep ${margin} px clear at the frame edges; inside that safe area, the working screen of the product (or its close view) takes at least 90% of the width or 80% of the height. Make the content on it big before making the panel big: a large panel with three small labels is still an empty frame. A standalone line of words spans at least 60% of the safe width, or is set at 120 px or more.`,
    `- Type is judged as seen, its size times the camera zoom when it lands: the text the viewer must read (the typed request, the changed value, the result) at 48 px or more as seen; other labels at least ${minTextPx(ratio)} px as seen. A line typed into a small field of a dense screen is readable only with the camera in close. Text on a panel sits at least 40 px inside it. Line up left edges on a few shared columns. Nothing overlaps except what sits on a panel, and no text crosses another.`,
    '- Software has state: animate behavior, not entrances. The interface settles in as one group, then the viewer gets a moment to find the target before anything moves. Elements that do not change stay fixed and visible across the shot; a value that changes is replaced in place, the old one leaving at the same instant the new one comes in.',
    '- A cursor only for a pointer action: it arrives, rests, then presses ("clickAt"), and the response comes after the press. Typing only for real text entry, at about 30 characters a second ("duration" = characters / 30).',
    '- Hold the decisive result still for at least 2 seconds, and any words on screen for at least one second plus a second for every 2.5 words, before the shot ends.',
    '- A pencil stroke underlines: its "y" sits 4 to 16 px below the bottom of the line it marks (the "y" of that line plus 1.15 times its "size"), never through the letters. Use it, the check and the accent only when they point at the result; never as decoration.',
    '- At most one "accent" element at a time; it moves from the action to the outcome. Aim for about 8 primitives in a shot, and cut decoration before cutting interface detail the case needs.',
    'There are no people in the film: show a person through what they type, read or click on a screen.',
  ].join('\n')
}

/**
 * What the motion designer adds for a film with no narrator: the script's lines are its words on
 * screen, the only place the story is told.
 */
export const UNVOICED_MOTION = [
  'This film has no narrator: it is told in words on screen over the score. Each shot carries "words" in place of a voice-over line, and they must be on screen.',
  '- Set the words of each shot exactly as given, never reworded: the script that holds them is approved and locked.',
  '- Set the words of each shot as one "text", large (64 to 120 px in a 16:9 frame), in the serif face for a title card on the stage alone or in the sans face above or beside a window. Never over the window: the sheet flags words that large covering a screen.',
  '- In a shot with a window and words, make room: scale the window to 1280 px wide, its height in the same proportion as its box, centred across the frame with its screen at y 340, and set the words centred between y 130 and y 290. In a 9:16 frame, scale it to 720 px wide with its screen at y 560 and the words above it. Element coordinates scale with the window.',
  '- Bring them in early (by 0.6 s). The shot lasts as long as its words take to read, then a beat more for a close-up: in a shot with a window, the words "leave" at the shot\'s "wordsLeaveAt", and right after (at "wordsLeaveAt" plus 0.1 s, over 0.8 to 1 s) the camera moves in on the panel the shot is about, so the viewer sees up close the value, the badge or the button the words named. A shot of words alone keeps its words to the end.',
  `- ${CLOSE_UP_FRAMING}`,
  '- The words say it once: never repeat them as a label inside the screen or in another text of the same shot.',
].join('\n')

const TRANSLATE_TASK = [
  'Translate the words on screen of every scene of the film, scene by scene and in order, so the film can ship in the language asked for.',
  'Keep each text as short as the original, or shorter, so it fits the same place. Write it as a native speaker would, matching the voice-over of that shot. Product names stay as they are.',
].join('\n')

/** The chapters of one language: the art direction's transitions and the spoken length of each line. */
function plannedChapters(state: VideoState, language: VideoLanguage): PlannedChapter[] {
  const { script, artDirection, narrations, request } = state
  if (!script) throw new MissingScriptError(request.videoId, 'animatic')
  if (!artDirection) throw new MissingStoryboardPartError(request.videoId, 'an art direction')
  const narration = narrations?.find((n) => n.language === language)
  if (!narration) throw new MissingStoryboardPartError(request.videoId, `the ${language} narration`)
  const chapters = script.beats.map((beat, i) => ({
    title: beat.beat[0].toUpperCase() + beat.beat.slice(1),
    transition: artDirection.shots[i]?.transition ?? 'cut',
    spokenSeconds: narration.lines[i]?.seconds ?? 0,
    text: narration.lines[i]?.text ?? beat.voiceover[language],
  }))
  // The voice sets the shortest film; the brief sets its length, reached by holding pictures.
  const target = state.brief?.durationSeconds
  if (!target) return chapters
  const weights = script.beats.map((_, i) => artDirection.shots[i]?.hold ?? 0)
  return fillToLength(chapters, weights, target, FILM_FPS)
}

/**
 * Animatic: the motion designer composes every shot once, from the art direction and the script,
 * timed to fit the shorter of the two narrations; the words on screen are then translated for the
 * other language. Each language gets its timeline from its own voice and a contact sheet, one still
 * per chapter, which the storyboard gate judges.
 */
export async function buildAnimatic(
  deps: { run: RunBot; videoDir?: string; sheetOf?: SheetOf },
  state: VideoState,
  ctx: Pick<StepContext, 'signal'>,
): Promise<Animatic> {
  const { request, script, artDirection } = state
  const ratio = ratioOf(request)
  const planned: Record<VideoLanguage, PlannedChapter[]> = {
    'pt-BR': plannedChapters(state, 'pt-BR'),
    'en-US': plannedChapters(state, 'en-US'),
  }
  const lengths = VIDEO_LANGUAGES.map((language) =>
    chapterTimes(planned[language], FILM_FPS).map((t) => t.end - t.start),
  )
  // Moves must be in 0.3 s before the shorter version of each chapter ends.
  const limits = lengths[0].map((_, i) => Math.min(...lengths.map((l) => l[i] ?? 0)) - 0.3)
  const screens = state.screens && 'screens' in state.screens ? state.screens.screens : []
  const screenTexts = screens.flatMap((screen) => Object.values(screen.texts))
  const assets = [
    ...(artDirection?.objects ?? []).map((object) => object.file),
    ...screens.map((screen) => screen.file),
  ]
  const background = artDirection?.background ?? 'dark'
  const brand = artDirection?.brand ?? DEFAULT_BRAND
  const notes = notesInForce(state, 'approve-storyboard') ?? notesInForce(state, 'approve-film')
  const unvoiced = narrationOf(request) === 'none'

  const shots = asData(
    'shots',
    (artDirection?.shots ?? []).map((shot, i) => ({
      shot: i,
      focus: shot.focus,
      object: shot.object
        ? artDirection?.objects.find((o) => o.name === shot.object)?.file
        : undefined,
      onScreen: script?.beats[i]?.onScreen,
      [unvoiced ? 'words' : 'voiceover']: script?.beats[i]?.voiceover['en-US'],
      everythingInBySeconds: Number(limits[i].toFixed(2)),
      ...(unvoiced
        ? { wordsLeaveAt: Number((limits[i] + 0.3 - CLOSE_UP_SECONDS).toFixed(2)) }
        : {}),
    })),
  )
  const compose = (fix?: { scenes: Scene[]; problems: SheetProblem[] }) =>
    deps.run({
      handle: 'motion',
      task: [
        MOTION_TASK(ratio),
        ...(unvoiced ? [UNVOICED_MOTION] : []),
        judgedBy('approve-storyboard'),
      ].join('\n\n'),
      message: [
        `Product: ${request.productName}`,
        `Background: ${background}`,
        '## The shots, with the script line each one plays under and how long it can last',
        shots,
        ...(screens.length > 0
          ? [
              '## The screens of the product, drawn and ready to place',
              asData(
                'screens',
                screens.map(({ file, shows, box, elements, scrolls }) => ({
                  asset: file,
                  shows,
                  box,
                  elements,
                  ...(scrolls ? { scrolls: Object.keys(scrolls) } : {}),
                })),
              ),
            ]
          : []),
        'Write the words on screen in English.',
        ...(notes && state.animatic
          ? [
              '## Your last scenes came back for revision',
              asData(
                'previous-version',
                state.animatic.films.find((film) => film.language === 'en-US')?.scenes,
              ),
              'The reviewer asked for this. Address every point that concerns the picture:',
              asData('review-notes', notes),
            ]
          : []),
        ...(fix
          ? [
              '## The layout check measured your scenes on screen',
              asData('your-scenes', fix.scenes),
              'Each problem names its scene. Fix every one and keep what works:',
              asData(
                'problems',
                fix.problems.map((p) => `scene ${p.chapter}: ${p.problem}`),
              ),
            ]
          : []),
      ].join('\n\n'),
      schema: motionSchema(
        limits,
        assets,
        ratio,
        screens.map(({ file, box, elements, name, scrolls }) => ({
          asset: file,
          box,
          elements,
          name,
          ...(scrolls ? { scrolls } : {}),
        })),
      ),
      submitWith: 'submit_scenes',
      signal: ctx.signal,
    })

  const root = videoDirOf(request.videoId, deps.videoDir)
  const sheetOf = deps.sheetOf ?? contactSheetOf
  /** Renders the scenes of one language and measures them on screen. */
  const measure = async (language: VideoLanguage, scenes: Scene[]) => {
    const timeline: Timeline = timelineOf(planned[language], scenes, FILM_FPS)
    const dir = join(root, `film-${language}`)
    // A revision may have fewer chapters: no still of the last round may be judged again.
    await rm(dir, { recursive: true, force: true })
    await writeComposition(dir, composeFilm(timeline, scenes, ratio, brand), root)
    return { timeline, ...(await sheetOf(dir, timeline, ratio)) }
  }
  // The motion designer sees its scenes measured on screen and fixes them before anyone reviews.
  let english: Scene[] = scenesOf((await compose()).scenes, background, screens, ratio)
  for (let fix = 1; fix <= LAYOUT_FIXES; fix++) {
    const { problems } = await measure('en-US', english)
    if (problems.length === 0) break
    english = scenesOf(
      (await compose({ scenes: english, problems })).scenes,
      background,
      screens,
      ratio,
    )
  }
  const portugueseOf = async (english: Scene[]): Promise<Scene[]> => {
    const translated = await deps.run({
      handle: 'motion',
      task: TRANSLATE_TASK,
      message: [
        'Language: Brazilian Portuguese (pt-BR)',
        '## The texts of each scene, in English',
        asData('texts', textsOf(english)),
        '## The voice-over of each shot in Portuguese',
        asData(
          'voiceover',
          (script?.beats ?? []).map((beat) => beat.voiceover['pt-BR']),
        ),
        ...(screenTexts.length > 0
          ? [
              '## The words on the screens of the product, in both languages',
              "A text that repeats words a screen shows takes the screen's Portuguese for them, character for character, so the film never shows one sentence two ways.",
              asData('screen-texts', screenTexts),
            ]
          : []),
      ].join('\n\n'),
      schema: translationSchema(english, screenTexts),
      submitWith: 'submit_texts',
      signal: ctx.signal,
    })
    // Points on the English stills move to where the Portuguese stills draw their elements, and a
    // framed shot is aimed again at its elements as the Portuguese stills draw them.
    const aimed = aimCamera(
      followElements(
        withLockedLines(
          english,
          withTexts(english, translated.texts),
          (script?.beats ?? []).map((beat) => beat.voiceover),
        ),
        screens,
      ),
      screens,
      ratio,
      'pt-BR',
    )
    return placeScrolls(placeEdits(aimed, screens, 'pt-BR'), screens, 'pt-BR').map((scene) => ({
      ...scene,
      primitives: scene.primitives.map((p) =>
        p.kind === 'image' ? { ...p, asset: localizedAsset(p.asset, 'pt-BR') } : p,
      ),
    }))
  }

  // The layout check measures the Portuguese film too: a longer line is squeezed or cut there
  // alone. The motion designer fixes it in the English scenes once, before anyone reviews.
  let portuguese = await portugueseOf(english)
  const measuredPortuguese = await measure('pt-BR', portuguese)
  if (measuredPortuguese.problems.length > 0) {
    english = scenesOf(
      (
        await compose({
          scenes: english,
          problems: measuredPortuguese.problems.map((p) => ({
            ...p,
            problem: `in the Portuguese film, ${p.problem}`,
          })),
        })
      ).scenes,
      background,
      screens,
      ratio,
    )
    portuguese = await portugueseOf(english)
  }
  const scenes: Record<VideoLanguage, Scene[]> = { 'en-US': english, 'pt-BR': portuguese }

  const films: FilmPlan[] = []
  for (const language of VIDEO_LANGUAGES) {
    const { timeline, ...sheet } = await measure(language, scenes[language])
    films.push({
      language,
      timeline,
      scenes: scenes[language],
      sheet: {
        stills: sheet.stills.map((still) => ({ ...still, file: relative(root, still.file) })),
        problems: sheet.problems,
      },
    })
  }
  return { ratio, films }
}
