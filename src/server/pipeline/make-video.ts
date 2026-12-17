import {
  Workflow,
  fn,
  type FnStep,
  type StepContext,
  type WorkflowBuilder,
  type WorkflowPersistenceOptions,
} from 'loopzero-sdk/workflow'
import { z } from 'zod'

import {
  APPROVAL_GATES,
  MAX_REVISIONS,
  VIDEO_LANGUAGES,
  approvalGateSchema,
  gateDecisionSchema,
  videoLanguageSchema,
  videoRequestSchema,
  type ApprovalGate,
  type VideoLanguage,
  type VideoRequest,
} from '../../shared/video.js'

/**
 * What one stage of the pipeline produced. Today every stage reports `built: false`: the specialist
 * bots are not wired yet, and this shape is what lets the pipeline, its gates and its durability be
 * proven first. Each stage gets its real output schema when its bot lands.
 */
export const stageResultSchema = z.object({
  stage: z.string(),
  built: z.literal(false),
})
export type StageResult = z.infer<typeof stageResultSchema>

export const narrationResultSchema = stageResultSchema.extend({
  language: videoLanguageSchema,
})
export type NarrationResult = z.infer<typeof narrationResultSchema>

/** One answer a gate received, kept so the next stage can read the notes and the owner the history. */
export const recordedDecisionSchema = z.intersection(
  gateDecisionSchema,
  z.object({ gate: approvalGateSchema, round: z.number().int().min(1) }),
)
export type RecordedDecision = z.infer<typeof recordedDecisionSchema>

/** Everything a video carries from one stage to the next. It is checkpointed after every stage. */
export const videoStateSchema = z.object({
  request: videoRequestSchema,
  brief: stageResultSchema.optional(),
  script: stageResultSchema.optional(),
  artDirection: stageResultSchema.optional(),
  screens: stageResultSchema.optional(),
  narrations: z.array(narrationResultSchema).optional(),
  animatic: stageResultSchema.optional(),
  composition: stageResultSchema.optional(),
  sound: stageResultSchema.optional(),
  render: stageResultSchema.optional(),
  review: stageResultSchema.optional(),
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
  writeBrief(state: VideoState, ctx: StepContext): Promise<StageResult>
  /** Scriptwriter: hook, beats and voice-over, locked before any visual work. */
  planScript(state: VideoState, ctx: StepContext): Promise<StageResult>
  /** Art director and storyboard artist: style frames from the brand kit, and the shot list. */
  directArt(state: VideoState, ctx: StepContext): Promise<StageResult>
  /** UI builder: the product's mini clone (DESIGN.md and screens with made-up data). */
  buildScreens(state: VideoState, ctx: StepContext): Promise<StageResult>
  /** Voice: the narration in one language, with the timing of every word. */
  narrate(state: VideoState, language: VideoLanguage, ctx: StepContext): Promise<NarrationResult>
  /** Still frames timed to the narration, so the film can be judged before it is animated. */
  buildAnimatic(state: VideoState, ctx: StepContext): Promise<StageResult>
  /** Motion designer and editor: the composition. */
  compose(state: VideoState, ctx: StepContext): Promise<StageResult>
  /** Sound designer: music and effects under the voice, and the final mix. */
  designSound(state: VideoState, ctx: StepContext): Promise<StageResult>
  render(state: VideoState, ctx: StepContext): Promise<StageResult>
  /** Creative director: checks the film against the brief and the rules before the gate. */
  review(state: VideoState, ctx: StepContext): Promise<StageResult>
}

/** Stages whose bots do not exist yet: each one only says it was not built. */
export const pendingStages: VideoStages = {
  writeBrief: () => Promise.resolve({ stage: 'brief', built: false }),
  planScript: () => Promise.resolve({ stage: 'script', built: false }),
  directArt: () => Promise.resolve({ stage: 'art-direction', built: false }),
  buildScreens: () => Promise.resolve({ stage: 'screens', built: false }),
  narrate: (_state, language) => Promise.resolve({ stage: 'narration', built: false, language }),
  buildAnimatic: () => Promise.resolve({ stage: 'animatic', built: false }),
  compose: () => Promise.resolve({ stage: 'composition', built: false }),
  designSound: () => Promise.resolve({ stage: 'sound', built: false }),
  render: () => Promise.resolve({ stage: 'render', built: false }),
  review: () => Promise.resolve({ stage: 'review', built: false }),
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
        return { artDirection, screens, narrations, animatic }
      },
    },
    'approve-film': {
      id: 'make-film',
      work: async (state, ctx) => {
        const composition = await stages.compose(state, ctx)
        const sound = await stages.designSound({ ...state, composition }, ctx)
        const render = await stages.render({ ...state, composition, sound }, ctx)
        const review = await stages.review({ ...state, composition, sound, render }, ctx)
        return { composition, sound, render, review }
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
