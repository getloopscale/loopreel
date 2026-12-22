import {
  Workflow,
  fn,
  type FnStep,
  type StepContext,
  type WorkflowBuilder,
  type WorkflowPersistenceOptions,
} from 'loopzero-sdk/workflow'
import { z } from 'zod'

import { ratioSchema, sceneSchema } from '../../shared/scene.js'
import { builtScreensSchema, type BuiltScreens } from '../../shared/screen.js'
import { timelineSchema } from '../../shared/timeline.js'

import {
  APPROVAL_GATES,
  MAX_REVISIONS,
  VIDEO_LANGUAGES,
  approvalGateSchema,
  briefSchema,
  directedArtSchema,
  gateDecisionSchema,
  scriptSchema,
  videoLanguageSchema,
  methodOf,
  videoRequestSchema,
  type ApprovalGate,
  type Brief,
  type DirectedArt,
  type Script,
  type VideoLanguage,
  type VideoRequest,
} from '../../shared/video.js'

/**
 * What a stage whose bot is not wired yet produced: only that it was not built. The brief and the
 * script have their real shapes; the others get theirs when their bots land.
 */
export const stageResultSchema = z.object({
  stage: z.string(),
  built: z.literal(false),
})
export type StageResult = z.infer<typeof stageResultSchema>

/** The voice-over of one language: each beat's line, its audio file and how long it is spoken. */
export const narrationResultSchema = z.object({
  language: videoLanguageSchema,
  lines: z.array(
    z.object({
      /** As written in the script: the subtitles show this. */
      text: z.string(),
      /** The line's audio, in the video's files; none in a film told in words on screen. */
      file: z.string().optional(),
      /** How long the voice speaks, measured on the audio. */
      seconds: z.number().positive(),
    }),
  ),
})
export type NarrationResult = z.infer<typeof narrationResultSchema>

/** One language of the film as the animatic plans it: its timing, its scenes and its contact sheet. */
export const filmPlanSchema = z.object({
  language: videoLanguageSchema,
  timeline: timelineSchema,
  scenes: z.array(sceneSchema),
  sheet: z.object({
    /** Visible product time per chapter. Older checkpoints only carry stills. */
    productSeconds: z.array(z.number().nonnegative()).optional(),
    /**
     * One still per chapter, at its mark; `file` is relative to the video's files, and `product`
     * says whether it shows a screen of the product (false for a video planned before it was measured).
     */
    stills: z.array(
      z.object({
        chapter: z.number().int(),
        title: z.string(),
        at: z.number(),
        file: z.string(),
        product: z.boolean().default(false),
      }),
    ),
    /** What the sheet found wrong, such as a line squeezed to fit. */
    problems: z.array(z.object({ chapter: z.number(), problem: z.string() })),
  }),
})
export type FilmPlan = z.infer<typeof filmPlanSchema>

/** The storyboard made watchable: the film of each language, planned and seen as stills. */
export const animaticSchema = z.object({ ratio: ratioSchema, films: z.array(filmPlanSchema) })
export type Animatic = z.infer<typeof animaticSchema>

/** The composition of each language, written as a HyperFrames page in the video's files. */
export const compositionSchema = z.object({
  films: z.array(z.object({ language: videoLanguageSchema, dir: z.string() })),
})
export type CompositionResult = z.infer<typeof compositionSchema>

/** The sound of each language: the narration placed on the timeline, mixed to web loudness. */
export const soundSchema = z.object({
  tracks: z.array(z.object({ language: videoLanguageSchema, file: z.string() })),
})
export type SoundResult = z.infer<typeof soundSchema>

/** The delivered film of each language. Files are relative to the video's files. */
export const renderResultSchema = z.object({
  films: z.array(
    z.object({ language: videoLanguageSchema, file: z.string(), seconds: z.number().positive() }),
  ),
})
export type RenderResult = z.infer<typeof renderResultSchema>

/** What the last check saw: a frame of each delivered film per chapter, and what it found wrong. */
export const filmReviewSchema = z.object({
  films: z.array(
    z.object({
      language: videoLanguageSchema,
      frames: z.array(
        z.object({
          chapter: z.number().int(),
          at: z.number(),
          file: z.string(),
          times: z.array(z.number()).length(4).optional(),
        }),
      ),
    }),
  ),
  problems: z.array(z.string()),
})
export type FilmReview = z.infer<typeof filmReviewSchema>

/**
 * A film written by the film author: its beats as the author submitted them, what the author left
 * open, the folder of its page in the video's files, and a still of each beat in each language.
 */
export const authoredSchema = z.object({
  title: z.string(),
  beats: z.array(
    z.object({ start: z.number().nonnegative(), end: z.number().positive(), text: z.string() }),
  ),
  /** The score's prompt, as the author wrote it for its beats. */
  music: z.string(),
  open: z.array(z.string()),
  dir: z.string(),
  stills: z.array(
    z.object({
      language: videoLanguageSchema,
      beat: z.number().int().nonnegative(),
      at: z.number(),
      file: z.string(),
    }),
  ),
})
export type Authored = z.infer<typeof authoredSchema>

/** One answer a gate received, kept so the next stage can read the notes and the owner the history. */
export const recordedDecisionSchema = z.intersection(
  gateDecisionSchema,
  z.object({ gate: approvalGateSchema, round: z.number().int().min(1) }),
)
export type RecordedDecision = z.infer<typeof recordedDecisionSchema>

/** Everything a video carries from one stage to the next. It is checkpointed after every stage. */
export const videoStateSchema = z.object({
  request: videoRequestSchema,
  brief: briefSchema.optional(),
  script: scriptSchema.optional(),
  artDirection: directedArtSchema.optional(),
  /** The rebuilt screens; a video made before the screen builder carries `built: false`. */
  screens: z.union([builtScreensSchema, stageResultSchema]).optional(),
  narrations: z.array(narrationResultSchema).optional(),
  animatic: animaticSchema.optional(),
  composition: compositionSchema.optional(),
  sound: soundSchema.optional(),
  render: renderResultSchema.optional(),
  review: filmReviewSchema.optional(),
  /** The film author's film, when the request asked for the author's method. */
  authored: authoredSchema.optional(),
  decisions: z.array(recordedDecisionSchema),
  /** Set when the video ends: the film was approved, or a gate rejected it. */
  outcome: z.enum(['approved', 'rejected']).optional(),
})
export type VideoState = z.infer<typeof videoStateSchema>

/**
 * The work of each specialist, in the order a video studio does it. A stage reads the latest
 * decision in `state.decisions` to know whether it is a revision and what the reviewer asked for. A
 * stage may run again after a crash, so it must be idempotent.
 */
export interface VideoStages {
  /** Strategist: turns the request into a closed brief (goal, audience, the one promise, proof). */
  writeBrief(state: VideoState, ctx: StepContext): Promise<Brief>
  /** Scriptwriter: hook, beats and voice-over, locked before any visual work. */
  planScript(state: VideoState, ctx: StepContext): Promise<Script>
  /** Art director: the look, one shot per beat, and the stills of the objects the shots show. */
  directArt(state: VideoState, ctx: StepContext): Promise<DirectedArt>
  /** Screen builder: the product's screens rebuilt with made-up data, drawn in both languages. */
  buildScreens(state: VideoState, ctx: StepContext): Promise<BuiltScreens | StageResult>
  /** Voice: the narration in one language, with the timing of every word. */
  narrate(state: VideoState, language: VideoLanguage, ctx: StepContext): Promise<NarrationResult>
  /** Still frames timed to the narration, so the film can be judged before it is animated. */
  buildAnimatic(state: VideoState, ctx: StepContext): Promise<Animatic>
  /**
   * Composer: the score at the length of the films, made with the storyboard so a failure stops
   * the video before the storyboard is judged; the film reuses it.
   */
  composeScore?(state: VideoState, ctx: StepContext): Promise<void>
  /** Motion designer and editor: the composition. */
  compose(state: VideoState, ctx: StepContext): Promise<CompositionResult>
  /** Sound designer: music and effects under the voice, and the final mix. */
  designSound(state: VideoState, ctx: StepContext): Promise<SoundResult>
  render(state: VideoState, ctx: StepContext): Promise<RenderResult>
  /** Creative director: checks the film against the brief and the rules before the gate. */
  review(state: VideoState, ctx: StepContext): Promise<FilmReview>
  /** Film author: writes the whole film as one page from the brief and the script. */
  authorFilm?(state: VideoState, ctx: StepContext): Promise<Authored>
  /** Renders the authored film in both languages, scores and mixes it, and checks it. */
  finishAuthoredFilm?(
    state: VideoState,
    ctx: StepContext,
  ): Promise<{ render: RenderResult; review: FilmReview }>
}

/** A video ordered by the author's method, on a studio that has no film author. */
export class MissingFilmAuthorError extends Error {
  constructor(videoId: string) {
    super(`video ${videoId} asks for the author's method, but this studio has no film author`)
    this.name = 'MissingFilmAuthorError'
  }
}

function authorOf(stages: VideoStages, state: VideoState) {
  const { authorFilm, finishAuthoredFilm } = stages
  if (!authorFilm || !finishAuthoredFilm) throw new MissingFilmAuthorError(state.request.videoId)
  return { authorFilm, finishAuthoredFilm }
}

/** Stages whose bots do not exist yet: each one only says it was not built. */
export const pendingStages: Pick<VideoStages, 'buildScreens'> = {
  buildScreens: () => Promise.resolve({ stage: 'screens', built: false }),
}

/** A revision asked for at the owner's review, after every allowed round was used. */
export class RevisionLimitError extends Error {
  constructor(gate: ApprovalGate, round: number) {
    super(
      `${gate} round ${round}: a revision was asked after ${MAX_REVISIONS} revisions; ` +
        'the owner review accepts only approve or reject',
    )
    this.name = 'RevisionLimitError'
  }
}

/** The review a gate waits on, read back from the id of the step that is waiting. */
export interface GateReview {
  gate: ApprovalGate
  round: number
  /** The review after the last allowed revision: the owner answers it, never a bot. */
  ownerOnly: boolean
}

export const reviewStepId = (gate: ApprovalGate, round: number) => `${gate}-r${round}`

/** Which gate and round a waiting step is, or `undefined` when the step is not a review. */
export function gateAt(stepId: string): GateReview | undefined {
  const match = /^(.+)-r(\d+)$/.exec(stepId)
  const gate = approvalGateSchema.safeParse(match?.[1])
  if (!match || !gate.success) return undefined
  const round = Number(match[2])
  if (round < 1 || round > MAX_REVISIONS + 1) return undefined
  return { gate: gate.data, round, ownerOnly: round === MAX_REVISIONS + 1 }
}

/** The video as the shared state holds it. Every step reads it from there, never from its input. */
const stateOf = (ctx: StepContext): VideoState => videoStateSchema.parse(ctx.state)

/** A gate is settled once a review approved or rejected it. */
const settled = (state: VideoState, gate: ApprovalGate) =>
  state.decisions.some(
    (entry) => entry.gate === gate && (entry.decision === 'approve' || entry.decision === 'reject'),
  )

/** Runs the work behind one gate and keeps every result in the shared state. */
type StageGroup = (state: VideoState, ctx: StepContext) => Promise<Partial<VideoState>>

/**
 * One gate, unrolled: the stage group, then up to `MAX_REVISIONS + 1` reviews. Each review waits
 * for an answer only while the gate is open; once it is settled, or the video was rejected, the
 * remaining steps pass straight through. A revision runs the stage group again with the notes.
 *
 * The workflow resumes AFTER the step that waited, and that next step receives the answer as its
 * input. That is why the state lives in `ctx.state` and why each review is a pair of steps: one
 * waits, the next applies the answer.
 */
function gateSteps(gate: ApprovalGate, id: string, work: StageGroup): FnStep[] {
  const steps: FnStep[] = [
    fn(id, async (_input: unknown, ctx) => {
      const state = stateOf(ctx)
      if (state.outcome !== undefined) return state
      const next = { ...state, ...(await work(state, ctx)) }
      ctx.setState(next)
      return next
    }),
  ]
  for (let round = 1; round <= MAX_REVISIONS + 1; round++) {
    const review = reviewStepId(gate, round)
    steps.push(
      fn(review, async (_input: unknown, ctx) => {
        const state = stateOf(ctx)
        if (state.outcome !== undefined || settled(state, gate)) return state
        return ctx.suspend({ gate, round, ownerOnly: round === MAX_REVISIONS + 1 })
      }),
      fn(`${review}-apply`, async (input: unknown, ctx) => {
        const state = stateOf(ctx)
        if (state.outcome !== undefined || settled(state, gate)) return state
        const answer = gateDecisionSchema.parse(input)
        if (answer.decision === 'revise' && round > MAX_REVISIONS) {
          throw new RevisionLimitError(gate, round)
        }
        let next: VideoState = {
          ...state,
          decisions: [...state.decisions, { ...answer, gate, round }],
        }
        if (answer.decision === 'reject') next = { ...next, outcome: 'rejected' }
        if (answer.decision === 'revise') next = { ...next, ...(await work(next, ctx)) }
        if (answer.decision === 'approve' && gate === 'approve-film') {
          next = { ...next, outcome: 'approved' }
        }
        ctx.setState(next)
        return next
      }),
    )
  }
  return steps
}

/**
 * The pipeline that turns a request into a film, in the order a video studio works: brief, script,
 * art direction and storyboard, screens, narration in both languages, animatic, composition, sound,
 * render and review.
 *
 * Four gates hold the work for a decision, at the checkpoints studios use to keep changes cheap: the
 * brief, the locked script, the animatic (the film as still frames over the narration, before
 * anything is animated) and the final film. A review may approve, reject (the video ends there) or
 * send the stage back with notes, up to `MAX_REVISIONS` times; the review after that is the owner's.
 * Who answers the other reviews (the creative director bot on autopilot, or the owner) is decided
 * outside the workflow.
 *
 * The run id is the video id, so the routes that start, follow and approve a video need nothing
 * else to find its run. Callers read the output with `videoStateSchema.parse`.
 */
export function createMakeVideoWorkflow(options: {
  stages: VideoStages
  persistence: WorkflowPersistenceOptions
}): Workflow<VideoRequest, unknown> {
  const { stages, persistence } = options
  const groups: Record<ApprovalGate, { id: string; work: StageGroup }> = {
    'approve-brief': {
      id: 'write-brief',
      work: async (state, ctx) => ({ brief: await stages.writeBrief(state, ctx) }),
    },
    'approve-script': {
      id: 'plan-script',
      work: async (state, ctx) => ({ script: await stages.planScript(state, ctx) }),
    },
    'approve-storyboard': {
      id: 'build-storyboard',
      work: async (state, ctx) => {
        if (methodOf(state.request) === 'author')
          return { authored: await authorOf(stages, state).authorFilm(state, ctx) }
        const artDirection = await stages.directArt(state, ctx)
        const screens = await stages.buildScreens({ ...state, artDirection }, ctx)
        const narrations = await Promise.all(
          VIDEO_LANGUAGES.map((language) =>
            stages.narrate({ ...state, artDirection, screens }, language, ctx),
          ),
        )
        const animatic = await stages.buildAnimatic(
          { ...state, artDirection, screens, narrations },
          ctx,
        )
        await stages.composeScore?.({ ...state, artDirection, screens, narrations, animatic }, ctx)
        return { artDirection, screens, narrations, animatic }
      },
    },
    'approve-film': {
      id: 'make-film',
      work: async (state, ctx) => {
        if (methodOf(state.request) === 'author') {
          const author = authorOf(stages, state)
          const last = state.decisions.at(-1)
          const sentBack = last?.gate === 'approve-film' && last.decision === 'revise'
          const authored =
            sentBack || !state.authored ? await author.authorFilm(state, ctx) : state.authored
          const finished = await author.finishAuthoredFilm({ ...state, authored }, ctx)
          return { authored, ...finished }
        }
        // A film sent back is fixed in its scenes: rendering the same animatic again changes
        // nothing, so the motion designer gets the notes first.
        const last = state.decisions.at(-1)
        const sentBack = last?.gate === 'approve-film' && last.decision === 'revise'
        const animatic = sentBack ? await stages.buildAnimatic(state, ctx) : state.animatic
        const filmed = { ...state, ...(animatic ? { animatic } : {}) }
        const composition = await stages.compose(filmed, ctx)
        const sound = await stages.designSound({ ...filmed, composition }, ctx)
        const render = await stages.render({ ...filmed, composition, sound }, ctx)
        const review = await stages.review({ ...filmed, composition, sound, render }, ctx)
        return { ...(animatic ? { animatic } : {}), composition, sound, render, review }
      },
    },
  }

  let builder: WorkflowBuilder<VideoRequest, unknown> = Workflow.create<VideoRequest>({
    name: 'make-video',
    description: 'Brief, script, storyboard, screens, narration, animatic, film and review.',
    persistence,
    inputSchema: videoRequestSchema,
    outputSchema: videoStateSchema,
    stateSchema: videoStateSchema,
  }).then(
    fn('accept-request', (input: unknown, ctx) => {
      const state: VideoState = { request: videoRequestSchema.parse(input), decisions: [] }
      ctx.setState(state)
      return state
    }),
  )

  for (const gate of APPROVAL_GATES) {
    const { id, work } = groups[gate]
    for (const step of gateSteps(gate, id, work)) builder = builder.then(step)
  }

  return builder.commit()
}
