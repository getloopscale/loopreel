import {
  Workflow,
  fn,
  type WorkflowPersistenceOptions,
  type StepContext,
} from 'loopzero-sdk/workflow'
import { z } from 'zod'

import {
  VIDEO_LANGUAGES,
  videoLanguageSchema,
  videoRequestSchema,
  type VideoLanguage,
  type VideoRequest,
} from '../../shared/video.js'

/**
 * What one stage of the pipeline produced. Today every stage reports `built: false`: the specialist
 * agents are not wired yet, and this shape is what lets the pipeline, its gates and its durability
 * be proven first. Each stage gets its real output schema when its agent lands.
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
})
export type VideoState = z.infer<typeof videoStateSchema>

/**
 * The work of each specialist, in the order a video studio does it. A stage may run again after a
 * crash, so it must be idempotent.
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
  /** Creative director: checks the film against the brief and the rules before a person sees it. */
  review(state: VideoState, ctx: StepContext): Promise<StageResult>
}

/** Stages whose agents do not exist yet: each one only says it was not built. */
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

/** The first step reads the request; every later one reads the state the step before it returned. */
const readState = (input: unknown): VideoState => {
  const request = videoRequestSchema.safeParse(input)
  return request.success ? { request: request.data } : videoStateSchema.parse(input)
}

type SingleStageField = Exclude<keyof VideoState, 'request' | 'narrations'>

/** A step that runs one specialist and keeps what it produced under `field`. */
const stageStep = (
  id: string,
  field: SingleStageField,
  run: (state: VideoState, ctx: StepContext) => Promise<StageResult>,
) =>
  fn(id, async (input: unknown, ctx) => {
    const state = readState(input)
    return { ...state, [field]: await run(state, ctx) }
  })

/**
 * The pipeline that turns a request into a film, in the order a video studio works: brief, script,
 * art direction and storyboard, screens, narration in both languages, animatic, composition, sound,
 * render and review.
 *
 * A person says yes four times, at the checkpoints studios use to keep changes cheap: the brief, the
 * locked script, the animatic (the film as still frames over the narration, before anything is
 * animated) and the final film. A "no" at any gate ends the run there.
 *
 * The run id is the video id, so the routes that start, follow and approve a video need nothing
 * else to find its run.
 *
 * The output is typed `unknown` because a suspend step widens it in the SDK; `outputSchema` checks it
 * at runtime, and callers read it with `videoStateSchema.parse`.
 */
export function createMakeVideoWorkflow(options: {
  stages: VideoStages
  persistence: WorkflowPersistenceOptions
}): Workflow<VideoRequest, unknown> {
  const { stages, persistence } = options
  return Workflow.create<VideoRequest>({
    name: 'make-video',
    description: 'Brief, script, storyboard, screens, narration, animatic, film and review.',
    persistence,
    inputSchema: videoRequestSchema,
    outputSchema: videoStateSchema,
  })
    .then(stageStep('write-brief', 'brief', stages.writeBrief))
    .suspend({ id: 'approve-brief', decision: 'approved' })
    .then(stageStep('plan-script', 'script', stages.planScript))
    .suspend({ id: 'approve-script', decision: 'approved' })
    .then(stageStep('direct-art', 'artDirection', stages.directArt))
    .then(stageStep('build-screens', 'screens', stages.buildScreens))
    .then(
      fn('narrate', async (input: unknown, ctx) => {
        const state = readState(input)
        const narrations = await Promise.all(
          VIDEO_LANGUAGES.map((language) => stages.narrate(state, language, ctx)),
        )
        return { ...state, narrations }
      }),
    )
    .then(stageStep('build-animatic', 'animatic', stages.buildAnimatic))
    .suspend({ id: 'approve-storyboard', decision: 'approved' })
    .then(stageStep('compose', 'composition', stages.compose))
    .then(stageStep('design-sound', 'sound', stages.designSound))
    .then(stageStep('render', 'render', stages.render))
    .then(stageStep('review', 'review', stages.review))
    .suspend({ id: 'approve-film', decision: 'approved' })
    .commit()
}
