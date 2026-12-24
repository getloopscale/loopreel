import {
  Workflow,
  fn,
  type FnStep,
  type StepContext,
  type WorkflowBuilder,
  type WorkflowPersistenceOptions,
} from 'loopzero-sdk/workflow'

import { type BuiltScreens } from '../../shared/screen.js'
import { AUTHOR_MINUTES } from '../studio/author/film-author.js'

import {
  APPROVAL_GATES,
  MAX_REVISIONS,
  VIDEO_LANGUAGES,
  gateDecisionSchema,
  methodOf,
  videoRequestSchema,
  type ApprovalGate,
  type Brief,
  type DirectedArt,
  type Script,
  type VideoLanguage,
  type VideoRequest,
} from '../../shared/video.js'
import {
  type Animatic,
  type Authored,
  type CompositionResult,
  type FilmReview,
  type NarrationResult,
  type RenderResult,
  type SoundResult,
  type StageResult,
  type VideoState,
  reviewStepId,
  videoStateSchema,
} from './state.js'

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
  /**
   * Renders the authored film in both languages, scores and mixes it, and checks it; delivers an
   * authored carousel as slides and a PDF.
   */
  finishAuthoredFilm?(
    state: VideoState,
    ctx: StepContext,
  ): Promise<{ render: RenderResult; review: FilmReview }>
  /** Keeps the lesson a revision leaves, for the specialists of its gate on later films. */
  keepLesson?(lesson: { gate: ApprovalGate; lesson: string; videoId: string }): Promise<void>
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
/**
 * The longest a job may run the stages between two gates: the most the film author may work on a
 * film, which falls between two gates, and 30 minutes for the stills or the render after it. A job
 * without this loses its worker's 30 second lease mid stage; one shorter than the author aborts it.
 */
export const STAGES_RUN_SECONDS = AUTHOR_MINUTES * 60 + 30 * 60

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
function gateSteps(
  gate: ApprovalGate,
  id: string,
  work: StageGroup,
  keepLesson?: VideoStages['keepLesson'],
): FnStep[] {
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
        if (answer.decision === 'revise' && answer.lesson && keepLesson)
          await keepLesson({ gate, lesson: answer.lesson, videoId: state.request.videoId })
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
    for (const step of gateSteps(gate, id, work, stages.keepLesson?.bind(stages)))
      builder = builder.then(step)
  }

  return builder.commit()
}
