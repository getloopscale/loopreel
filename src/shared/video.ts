import { z } from 'zod'

/**
 * The four kinds of video LoopReel makes. Each one has its own story shape and pacing; anything
 * that is not about a software product is out of scope (README, "What it makes").
 */
export const VIDEO_KINDS = ['demo', 'launch', 'tutorial', 'short'] as const
export const videoKindSchema = z.enum(VIDEO_KINDS)
export type VideoKind = z.infer<typeof videoKindSchema>

/** Every video ships in both languages. */
export const VIDEO_LANGUAGES = ['pt-BR', 'en-US'] as const
export const videoLanguageSchema = z.enum(VIDEO_LANGUAGES)
export type VideoLanguage = z.infer<typeof videoLanguageSchema>

/**
 * What a person asks for. `videoId` is minted by the server when the request is accepted, so the
 * caller can follow and approve the video with it. With `autopilot` on (the default), the creative
 * director decides every gate; with it off, every gate waits for the owner's review.
 */
export const videoRequestSchema = z.object({
  videoId: z.uuid(),
  kind: videoKindSchema,
  // One line: the name reaches the bots' prompts as is, and a line break would let it pose as a
  // new instruction.
  productName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[^\r\n]*$/, 'productName must be one line'),
  brief: z.string().trim().min(1).max(4000),
  autopilot: z.boolean().default(true),
})
export type VideoRequest = z.infer<typeof videoRequestSchema>

/**
 * The brief the strategist closes before anyone writes: who the film is for, the one promise, and
 * which claims the request backs. A claim the request does not back goes to `openQuestions`, never
 * into the film.
 */
export const briefSchema = z.object({
  audience: z.string().trim().min(1).max(500),
  /** What bothers the viewer today, in words they would say themselves. */
  pain: z.string().trim().min(1).max(500),
  /** The one thing the viewer must leave knowing, plain enough for someone outside the field. */
  promise: z.string().trim().min(1).max(300),
  /** Facts the film may state, each one taken from the request. */
  claims: z.array(z.string().trim().min(1).max(300)).max(10),
  /** The one next step the film ends on, or "none" when it only teaches. */
  callToAction: z.string().trim().min(1).max(200),
  durationSeconds: z.number().int().min(10).max(300),
  /** What the request leaves open, and claims it makes without anything to back them. */
  openQuestions: z.array(z.string().trim().min(1).max(300)).max(10),
})
export type Brief = z.infer<typeof briefSchema>

/** The beats of a story whose hero is the viewer, in the order a film tells them. */
export const STORY_BEATS = [
  'hook',
  'pain',
  'worse',
  'turn',
  'plan',
  'obstacle',
  'proof',
  'offer',
] as const
export const storyBeatSchema = z.enum(STORY_BEATS)

/** What the narrator says over one beat, in every language the video ships in. */
export const voiceoverSchema = z.object({
  'pt-BR': z.string().trim().min(1).max(400),
  'en-US': z.string().trim().min(1).max(400),
})

/** The locked script: what each beat shows and what the narrator says over it. */
export const scriptSchema = z.object({
  beats: z
    .array(
      z.object({
        beat: storyBeatSchema,
        /** What is on screen while the beat plays: a real screen of the product, or the person. */
        onScreen: z.string().trim().min(1).max(500),
        voiceover: voiceoverSchema,
      }),
    )
    .min(4)
    .max(12)
    .refine((beats) => beats[0]?.beat === 'hook', 'the script opens on the hook'),
})
export type Script = z.infer<typeof scriptSchema>

/**
 * The points where the pipeline stops for a person's yes, in the order they come: the checkpoints a
 * video studio uses so that a change of direction costs little.
 */
export const APPROVAL_GATES = [
  'approve-brief',
  'approve-script',
  'approve-storyboard',
  'approve-film',
] as const
export const approvalGateSchema = z.enum(APPROVAL_GATES)
export type ApprovalGate = z.infer<typeof approvalGateSchema>

/**
 * How many times a gate may send its stage back for another round. The review after the last
 * revision is always the owner's, so an autonomous team cannot loop on one stage forever.
 */
export const MAX_REVISIONS = 3

/**
 * The answer to a gate: go on, do the stage again with these notes, or stop the video. A revision
 * without notes would leave the specialist guessing what to change, so it is refused.
 */
export const gateDecisionSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approve'), notes: z.string().trim().max(2000).optional() }),
  z.object({ decision: z.literal('revise'), notes: z.string().trim().min(1).max(2000) }),
  z.object({ decision: z.literal('reject'), notes: z.string().trim().max(2000).optional() }),
])
export type GateDecision = z.infer<typeof gateDecisionSchema>

/** What a person sends to order a video: the request without its id, which the server mints. */
export const videoOrderSchema = videoRequestSchema.omit({ videoId: true })
export type VideoOrder = z.infer<typeof videoOrderSchema>

/**
 * Where a video is, as the API reports it.
 * - `not_started`: no run carries this id yet. The job may still be queued, or the id was never
 *   ordered: the two look the same until a run starts.
 * - `working`: a stage is running.
 * - `failed`: a stage failed or was cancelled; `afterStep` is the last step that finished, the one
 *   the work picks up from. The job tries again while it has attempts left, so a failed video can go
 *   back to working; once the job gives up, it stays failed.
 * - `waiting`: a gate waits for a review. `ownerOnly` marks the review after the last revision.
 * - `approved` and `rejected`: the video ended.
 */
export const videoStatusSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('not_started') }),
  z.object({ status: z.literal('working'), step: z.string() }),
  z.object({ status: z.literal('failed'), afterStep: z.string() }),
  z.object({
    status: z.literal('waiting'),
    gate: approvalGateSchema,
    round: z.number().int().min(1),
    ownerOnly: z.boolean(),
  }),
  z.object({ status: z.literal('approved') }),
  z.object({ status: z.literal('rejected') }),
])
export type VideoStatus = z.infer<typeof videoStatusSchema>
