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
 * agents that write the script, build the screens, narrate, compose, render and review are not
 * wired yet, and this shape is what lets the pipeline, its gates and its durability be proven first.
 * Each stage gets its real output schema when its agent lands.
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
  script: stageResultSchema.optional(),
  screens: stageResultSchema.optional(),
  narrations: z.array(narrationResultSchema).optional(),
  composition: stageResultSchema.optional(),
  render: stageResultSchema.optional(),
  review: stageResultSchema.optional(),
})
export type VideoState = z.infer<typeof videoStateSchema>

/** The work behind each stage. A stage may run again after a crash, so it must be idempotent. */
export interface VideoStages {
  planScript(state: VideoState, ctx: StepContext): Promise<StageResult>
  buildScreens(state: VideoState, ctx: StepContext): Promise<StageResult>
  narrate(state: VideoState, language: VideoLanguage, ctx: StepContext): Promise<NarrationResult>
  compose(state: VideoState, ctx: StepContext): Promise<StageResult>
  render(state: VideoState, ctx: StepContext): Promise<StageResult>
  review(state: VideoState, ctx: StepContext): Promise<StageResult>
}

/** Stages whose agents do not exist yet: each one only says it was not built. */
export const pendingStages: VideoStages = {
  planScript: () => Promise.resolve({ stage: 'script', built: false }),
  buildScreens: () => Promise.resolve({ stage: 'screens', built: false }),
  narrate: (_state, language) => Promise.resolve({ stage: 'narration', built: false, language }),
  compose: () => Promise.resolve({ stage: 'composition', built: false }),
  render: () => Promise.resolve({ stage: 'render', built: false }),
  review: () => Promise.resolve({ stage: 'review', built: false }),
}

/** The first step reads the request; every later one reads the state the step before it returned. */
const readState = (input: unknown): VideoState => {
  const request = videoRequestSchema.safeParse(input)
  return request.success ? { request: request.data } : videoStateSchema.parse(input)
}

/**
 * The pipeline that turns a request into a film: script, screens, narration in both languages,
 * composition, render and review, with a person's yes before the screens are built, before the
 * narration is paid for, and before the film is final. A "no" at any gate ends the run there.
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
    description: 'Script, screens, narration, composition, render and review of one video.',
    persistence,
    inputSchema: videoRequestSchema,
    outputSchema: videoStateSchema,
  })
    .then(
      fn('plan-script', async (input: unknown, ctx) => {
        const state = readState(input)
        return { ...state, script: await stages.planScript(state, ctx) }
      }),
    )
    .suspend({ id: 'approve-script', decision: 'approved' })
    .then(
      fn('build-screens', async (input: unknown, ctx) => {
        const state = readState(input)
        return { ...state, screens: await stages.buildScreens(state, ctx) }
      }),
    )
    .suspend({ id: 'approve-screens', decision: 'approved' })
    .then(
      fn('narrate', async (input: unknown, ctx) => {
        const state = readState(input)
        const narrations = await Promise.all(
          VIDEO_LANGUAGES.map((language) => stages.narrate(state, language, ctx)),
        )
        return { ...state, narrations }
      }),
    )
    .then(
      fn('compose', async (input: unknown, ctx) => {
        const state = readState(input)
        return { ...state, composition: await stages.compose(state, ctx) }
      }),
    )
    .then(
      fn('render', async (input: unknown, ctx) => {
        const state = readState(input)
        return { ...state, render: await stages.render(state, ctx) }
      }),
    )
    .then(
      fn('review', async (input: unknown, ctx) => {
        const state = readState(input)
        return { ...state, review: await stages.review(state, ctx) }
      }),
    )
    .suspend({ id: 'approve-film', decision: 'approved' })
    .commit()
}
