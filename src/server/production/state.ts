/**
 * The state of a video as its workflow keeps it: what each stage returns, every decision taken at
 * a gate, and how a waiting step names its gate and round. Bots and routes read these contracts;
 * only the workflow writes the state.
 */
import { z } from 'zod'

import { ratioSchema, sceneSchema } from '../../shared/scene.js'
import { builtScreensSchema } from '../../shared/screen.js'
import { timelineSchema } from '../../shared/timeline.js'
import {
  MAX_REVISIONS,
  approvalGateSchema,
  briefSchema,
  directedArtSchema,
  gateDecisionSchema,
  scriptSchema,
  videoLanguageSchema,
  videoRequestSchema,
  type ApprovalGate,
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

/**
 * The delivered piece of each language. Files are relative to the video's files. A film is its MP4
 * and its length; a carousel is its PDF, its slide count as `seconds`, and one PNG per slide.
 */
export const renderResultSchema = z.object({
  films: z.array(
    z.object({
      language: videoLanguageSchema,
      file: z.string(),
      seconds: z.number().positive(),
      slides: z.array(z.string()).optional(),
      /** The film with its sound effects and no score, for an editor who lays their own music. */
      withoutMusic: z.string().optional(),
    }),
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
  /** The author's note for the score; empty for a carousel, which has no sound. */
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

/** A video waits at a step whose id names no gate review. */
export class UnknownWaitingStepError extends Error {
  constructor(videoId: string, stepId: string) {
    super(`video ${videoId} waits at step "${stepId}", which is not a gate review`)
    this.name = 'UnknownWaitingStepError'
  }
}
