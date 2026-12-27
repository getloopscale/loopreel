import type { StepContext } from 'loopzero-sdk/workflow'

import {
  briefSchema,
  isCarousel,
  narrationOf,
  scriptDraftSchema,
  VIDEO_LANGUAGES,
  type ApprovalGate,
  type Brief,
  type Script,
} from '../../shared/video'
import type { VideoStages } from './workflow'
import type { VideoState } from './state'
import { studioSounds } from '../studio/sound/cues'
import { chosenComposer } from '../studio/composer/chosen'
import { MissingFilmAuthorError } from './workflow'
import { writeScoreBrief } from '../studio/sound/score-brief'
import { lessonLines, lessonsAt, recordLesson } from '../studio/director/lessons'
import {
  authorFilmStage,
  finishAuthoredFilmStage,
  finishCarouselStage,
  type RenderPictures,
  type AuthoredServices,
} from '../studio/author/stages'
import { authorFilm } from '../studio/author/film-author'
import { type MakeImages, modalImages } from '../studio/author/images'
import { modalFilmRenderer } from '../platform/modal-render'
import { modalClient } from '../platform/modal'
import { spendLedger } from '../platform/spend'
import { buildAnimatic } from '../methods/storyboard/animatic'
import { directArt, type RenderObject } from '../methods/storyboard/art-direction'
import {
  compose,
  designSound,
  scoreFor,
  realFilmTools,
  render,
  reviewFilm,
  type FilmTools,
} from '../methods/storyboard/film-stages'
import { runStudioBot } from '../studio/team/ask'
import { type ComposeScore } from '../studio/composer/elevenlabs-score'
import { elevenLabsSpeech, narrate, type Speak } from '../studio/narrator/narration'
import { makeSceneObject } from '../methods/storyboard/object-design'
import { storyMethod } from '../studio/team/story'
import { judgedBy } from '../studio/team/team'
import { buildScreens, type DrawScreen } from '../methods/storyboard/screens'
import { type RunBot, asData, earlierNotes, revisionNotes } from '../studio/team/notes'

/** The script was asked for before the brief existed: the workflow ran its steps out of order. */
export class MissingBriefError extends Error {
  constructor(videoId: string) {
    super(`video ${videoId} reached the script without a brief`)
    this.name = 'MissingBriefError'
  }
}

/** What every writer reads about the order: its kind, the product and the request as written. */
function orderLines(state: VideoState): string[] {
  const { kind, productName, brief } = state.request
  return [
    `Kind of video: ${kind}`,
    `Product: ${productName}`,
    '## The request',
    asData('request', brief),
  ]
}

/** The revision part of a message: the work sent back and what the reviewer asked for. */
function revisionLines(
  previous: unknown,
  notes: string | undefined,
  earlier: readonly string[] = [],
): string[] {
  if (notes === undefined || previous === undefined) return []
  return [
    '## Your last version came back for revision',
    asData('previous-version', previous),
    ...(earlier.length > 0
      ? [
          'Notes from earlier rounds of this review. They still hold: keep every fix they asked for.',
          asData('earlier-notes', earlier.join('\n\n')),
        ]
      : []),
    'The creative director asked for this. Address every point:',
    asData('review-notes', notes),
  ]
}

const BRIEF_TASK = [
  'Close the brief for the video ordered. Everything after it is built from this brief, so leave nothing for the team to guess. A brief is a decision, not a summary of the request: choose.',
  '- "audience": who watches, specific enough to picture one person: their job, the tool they use today and the moment they would watch this.',
  '- "pain": what bothers that person today, in their own words, as they would say it to a colleague.',
  '- "promise": the one thing they must leave knowing, in one sentence of at most 15 words, with no "and". If you need two sentences, you have two films: keep the stronger one.',
  '- "claims": only facts the request states, each one something a screen can show. A claim the request makes without anything to back it does not go here.',
  '- "openQuestions": what the request leaves open, and each claim it makes without backing. The team works around these; it never fills them in.',
  '- "callToAction": the one next step, with the place to take it when the request gives one, or "none" when the video only teaches.',
  '- "durationSeconds": the length the story needs, within what its kind allows. Shorter wins: a launch film with one case lands in 45 to 75 seconds.',
  'Write the brief in English.',
].join('\n')

/** Runs one task of a bot; `runStudioBot` in the app, a fake in tests. */

/** Strategist: turns the request into a closed brief. */
async function writeBrief(run: RunBot, state: VideoState, ctx: StepContext): Promise<Brief> {
  return run({
    handle: 'strategist',
    task: [BRIEF_TASK, storyMethod(state.request.kind), judgedBy('approve-brief')].join('\n\n'),
    message: [
      ...orderLines(state),
      ...revisionLines(
        state.brief,
        revisionNotes(state, 'approve-brief'),
        earlierNotes(state, 'approve-brief'),
      ),
    ].join('\n\n'),
    schema: briefSchema,
    submitWith: 'submit_brief',
    signal: ctx.signal,
  })
}

/**
 * The word budget. The owner's reference film (90 s, LoopScale's production manual) speaks 169
 * Brazilian Portuguese words in 61 s of voice: 2.76 words a second while speaking, about a third of
 * the film left to the picture, so 1.9 words per second of film. English promo narration runs at
 * 130 to 150 words a minute while speaking (voice-over guides, read 2026-12-18), which leaves about
 * 1.6 per second of film at the same share of silence.
 */
const SCRIPT_TASK = [
  'Write the script of the video from the approved brief.',
  '- First weigh three storylines, three different ways into the same promise: for example the mess before the product, one change late in the work that the product absorbs, or the result first and how it came to be. Each is a "logline" of one sentence (who, the moment, what the product does, what they see at the end) and an "angle" that says what sets it apart. Put the strongest by the criteria below in "chosen" (0, 1 or 2) and write the entries for that one alone.',
  '- One entry per continuous framing, in the order the film plays them; the first is the hook. Repeat a beat type for a closer view or a new screen. Keep an action and the response it causes in one entry when the framing stays the same.',
  '- "onScreen" says exactly what the viewer sees, so the art director and the screen builder can draw it without asking: which screen of the product, the exact visible text (what the person types, word for word, and the labels, values and controls that matter), the action, and the state the entry ends on. Or a standalone line of words of at most 7 words. Or a physical object the story is about. The film draws no people: show the person in the story through what they type, read or click. Never a screen of something the product does not do, and never a note to the crew.',
  `- "voiceover" is what the narrator says over the entry, in each language (${VIDEO_LANGUAGES.join(', ')}). Write each language as a native speaker would say it, not as a translation.`,
  '- Write for the ear: at most two short sentences per entry, and a few words is often better, so the picture has room. Each sentence under 15 words, one idea, plain words, active verbs, no parentheses, slashes, symbols, abbreviations or lists. Numbers as a speaker says them ("forty percent", "quarenta por cento").',
  '- The voice adds what the picture cannot show (why it matters, what it changes) and does not recite the screen; name a control only when the viewer needs it to act. Keep the voice light over the decisive change, so the viewer can watch it happen.',
  '- A spoken fact is one of the brief\'s "claims". Nothing from "openQuestions" is stated as true.',
  '- The whole voice-over fits the brief\'s "durationSeconds" said calmly, with a third of the film left to the picture alone: about 1.9 words per second of film in Brazilian Portuguese and 1.6 in English. A film of 60 seconds carries about 115 Portuguese words and 95 English ones; never more. The recorded voice sets the final timing.',
].join('\n')

/**
 * What changes for a film told in words on screen over the score alone: the lines are read, not
 * heard, so they are shorter and fewer, and each one is the words the film shows for its entry.
 */
export const UNVOICED_SCRIPT = [
  'This film has no narrator. It is told in words on screen over the score, as most launch films of the big labs are.',
  '- "voiceover" holds the words the film shows over the entry, in each language: a title of at most 7 words, every entry with its own line and no line repeated. The film sets each one large, on the stage or beside the screen, and holds it long enough to be read.',
  '- Write to be read in a glance: a short statement or a fragment, plain words, sentence case, no full stop at the end of a fragment. The rules for the ear and the word budget above do not apply; across the film, at most one line for every 4 seconds.',
].join('\n')

/** The lessons left at `gates`, as a section of a bot's message; nothing without a lessons file. */
async function lessonSection(
  lessonsFile: string | undefined,
  gates: readonly ApprovalGate[],
): Promise<string[]> {
  return lessonsFile ? lessonLines(await lessonsAt(lessonsFile, gates)) : []
}

/** Scriptwriter: the hook, the beats and the voice-over in both languages, from the brief. */
async function planScript(
  run: RunBot,
  state: VideoState,
  ctx: StepContext,
  lessonsFile?: string,
): Promise<Script> {
  if (!state.brief) throw new MissingBriefError(state.request.videoId)
  return run({
    handle: 'scriptwriter',
    task: [
      SCRIPT_TASK,
      ...(narrationOf(state.request) === 'none' ? [UNVOICED_SCRIPT] : []),
      storyMethod(state.request.kind),
      judgedBy('approve-script'),
    ].join('\n\n'),
    message: [
      ...orderLines(state),
      '## The approved brief',
      asData('brief', state.brief),
      ...(await lessonSection(lessonsFile, ['approve-script'])),
      ...revisionLines(
        state.script,
        revisionNotes(state, 'approve-script'),
        earlierNotes(state, 'approve-script'),
      ),
    ].join('\n\n'),
    schema: scriptDraftSchema,
    submitWith: 'submit_script',
    signal: ctx.signal,
  })
}

/** Designs an object with the art director and renders it on Modal, under Modal's monthly cap. */
const renderObjectOnModal: RenderObject = async (brief, signal) => {
  const { render } = await makeSceneObject(brief, {
    run: runStudioBot,
    client: modalClient(),
    ledger: spendLedger(),
    ...(signal ? { signal } : {}),
  })
  return render.png
}

/** What the studio's stages call outside the process; the real services unless a test says otherwise. */
export type StudioServices = {
  run: RunBot
  drawScreen?: DrawScreen
  renderObject: RenderObject
  speak: Speak
  /** Composes the score; without it the film has the voice alone. */
  compose?: ComposeScore
  film: FilmTools
  /** The film author, for videos ordered by the author's method. */
  writeFilm?: AuthoredServices['write']
  /** Renders an authored film's pictures on another machine; left out, they render here. */
  renderPictures?: RenderPictures
  /** Where each video's files go; `LOOPREEL_VIDEO_DIR` unless given. */
  videoDir?: string
  /** Where the lessons the director leaves are kept and read; left out, the studio keeps none. */
  lessonsFile?: string
  /** Draws images for the film author; left out, the author has no image tool. */
  images?: MakeImages
}

/** The real services, each made on its first call, so a missing key fails the stage that needs it. */
const realServices: StudioServices = {
  run: runStudioBot,
  renderObject: renderObjectOnModal,
  speak: (lines, signal) => elevenLabsSpeech()(lines, signal),
  compose: chosenComposer,
  film: realFilmTools,
  writeFilm: authorFilm,
  images: modalImages,
  // Drawing 60 frames a second in Chrome is the studio's heaviest work: it runs on Modal.
  renderPictures: modalFilmRenderer(),
}

/** A video ordered by the author's method on a studio with no composer for its score. */
export class MissingComposerError extends Error {
  override name = 'MissingComposerError'
}

function authoredServices(services: StudioServices): AuthoredServices {
  const { writeFilm, compose } = services
  if (!writeFilm) throw new MissingFilmAuthorError('this studio')
  if (!compose) throw new MissingComposerError('the author method needs a composer for the score')
  const workers = Number(process.env.LOOPREEL_RENDER_WORKERS ?? 3)
  return {
    write: writeFilm,
    compose,
    workers,
    sounds: studioSounds,
    scoreBrief: writeScoreBrief,
    ...(services.images ? { images: services.images } : {}),
    ...(services.renderPictures ? { renderPictures: services.renderPictures } : {}),
    ...(services.videoDir ? { videoDir: services.videoDir } : {}),
    ...(services.lessonsFile ? { lessonsFile: services.lessonsFile } : {}),
  }
}

/** The studio's stages, by their bots. */
export function createStudioStages(overrides: Partial<StudioServices> = {}): VideoStages {
  const services = { ...realServices, ...overrides }
  const { run, lessonsFile } = services
  return {
    writeBrief: (state, ctx) => writeBrief(run, state, ctx),
    planScript: (state, ctx) => planScript(run, state, ctx, services.lessonsFile),
    directArt: (state, ctx) => directArt(services, state, ctx),
    buildScreens: (state, ctx) => buildScreens(services, state, ctx),
    narrate: (state, language, ctx) => narrate(services, state, language, ctx),
    buildAnimatic: (state, ctx) => buildAnimatic(services, state, ctx),
    composeScore: async (state, ctx) => {
      await scoreFor(
        state,
        {
          ...(services.compose ? { compose: services.compose } : {}),
          ...(services.videoDir ? { videoDir: services.videoDir } : {}),
        },
        ctx?.signal,
      )
    },
    compose: (state) => compose(state, services.videoDir),
    designSound: (state, ctx) =>
      designSound(
        state,
        services.film,
        {
          ...(services.compose ? { compose: services.compose } : {}),
          ...(services.videoDir ? { videoDir: services.videoDir } : {}),
        },
        ctx?.signal,
      ),
    render: (state) => render(state, services.film, services.videoDir),
    review: (state) => reviewFilm(state, services.film, services.videoDir),
    authorFilm: (state, ctx) => authorFilmStage(authoredServices(services), state, ctx),
    // A carousel is delivered as slides and a PDF; a film is rendered, scored and mixed.
    finishAuthoredFilm: (state, ctx) =>
      isCarousel(state.request)
        ? finishCarouselStage(authoredServices(services), state)
        : finishAuthoredFilmStage(authoredServices(services), state, ctx),
    ...(lessonsFile
      ? {
          keepLesson: (lesson: { gate: ApprovalGate; lesson: string; videoId: string }) =>
            recordLesson(lessonsFile, { ...lesson, at: new Date().toISOString() }),
        }
      : {}),
  }
}
