import { z } from 'zod'

import { brandSchema } from './brand'
import { assetNameSchema } from './scene'
import { TRANSITIONS } from './timeline'

/**
 * The kinds of piece LoopReel makes: four kinds of video, each with its own story shape and
 * pacing, and an image carousel of slides for LinkedIn and Instagram. Anything that is not about a
 * software product is out of scope (README, "What it makes").
 */
export const VIDEO_KINDS = ['demo', 'launch', 'tutorial', 'short', 'carousel'] as const
export const videoKindSchema = z.enum(VIDEO_KINDS)
export type VideoKind = z.infer<typeof videoKindSchema>

/**
 * Where the piece plays: a film is "landscape" (16:9) for YouTube, a site or a demo, or "vertical"
 * (9:16) for Shorts, Reels and TikTok; a carousel is "portrait" (4:5, the size feeds show largest)
 * or "square" (1:1). Unset, a short is vertical, a carousel portrait and every other kind landscape.
 */
export const VIDEO_FORMATS = ['landscape', 'vertical', 'portrait', 'square'] as const
const FILM_FORMATS: readonly VideoFormat[] = ['landscape', 'vertical']
export const videoFormatSchema = z.enum(VIDEO_FORMATS)
export type VideoFormat = z.infer<typeof videoFormatSchema>

/**
 * Whether a narrator speaks the story ("voice") or the film carries it in words on screen over
 * the score alone ("none"), as most launch films of the big labs do.
 */
export const NARRATIONS = ['voice', 'none'] as const
export const narrationSchema = z.enum(NARRATIONS)
export type Narration = z.infer<typeof narrationSchema>

/**
 * How the film is made after the script is approved: "storyboard" by the art director, screen
 * builder, narrator and animatic stages, or "author" by the film author, who writes the whole film
 * as one page in words on screen and is scored and rendered from it. Unset, "storyboard".
 */
export const FILM_METHODS = ['storyboard', 'author'] as const
export const filmMethodSchema = z.enum(FILM_METHODS)
export type FilmMethod = z.infer<typeof filmMethodSchema>

/** Every video ships in both languages. */
export const VIDEO_LANGUAGES = ['pt-BR', 'en-US'] as const
export const videoLanguageSchema = z.enum(VIDEO_LANGUAGES)
export type VideoLanguage = z.infer<typeof videoLanguageSchema>

/**
 * What a person asks for. `videoId` is minted by the server when the request is accepted, so the
 * caller can follow and approve the video with it. With `autopilot` on (the default), the creative
 * director decides every gate; with it off, every gate waits for the owner's review.
 */
const videoRequestFields = z.object({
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
  narration: narrationSchema.optional(),
  format: videoFormatSchema.optional(),
  method: filmMethodSchema.optional(),
})

/**
 * A request whose kind, format and method go together: a carousel is portrait or square and made
 * by the film author; a film is landscape or vertical.
 */
function consistentPiece(
  request: Pick<z.infer<typeof videoRequestFields>, 'kind' | 'format' | 'method'>,
  ctx: z.RefinementCtx,
) {
  const carousel = request.kind === 'carousel'
  if (request.format && carousel === FILM_FORMATS.includes(request.format))
    ctx.addIssue({
      code: 'custom',
      path: ['format'],
      message: carousel
        ? `a carousel is portrait or square, not ${request.format}`
        : `a film is landscape or vertical, not ${request.format}`,
    })
  if (carousel && request.method === 'storyboard')
    ctx.addIssue({
      code: 'custom',
      path: ['method'],
      message: 'only the film author makes a carousel',
    })
}

export const videoRequestSchema = videoRequestFields.superRefine(consistentPiece)
export type VideoRequest = z.infer<typeof videoRequestSchema>

/** Whether the request is for an image carousel rather than a film. */
export const isCarousel = (request: Pick<VideoRequest, 'kind'>): boolean =>
  request.kind === 'carousel'

/**
 * How the requested piece is made: the method asked for, or the storyboard stages; a carousel is
 * always the film author's.
 */
export const methodOf = (request: Pick<VideoRequest, 'kind' | 'method'>): FilmMethod =>
  isCarousel(request) ? 'author' : (request.method ?? 'storyboard')

/**
 * Whether a requested film is narrated: unset, as in every video ordered before the choice, it is.
 * A carousel is read, never narrated.
 */
export const narrationOf = (request: Pick<VideoRequest, 'kind' | 'narration'>): Narration =>
  isCarousel(request) ? 'none' : (request.narration ?? 'voice')

/** Where a requested film plays: the format asked for, or the one its kind implies. */
export const formatOf = (request: Pick<VideoRequest, 'kind' | 'format'>): VideoFormat =>
  request.format ??
  (request.kind === 'short' ? 'vertical' : request.kind === 'carousel' ? 'portrait' : 'landscape')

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
        /** What is on screen while the beat plays: a screen of the product, words, or an object. */
        onScreen: z.string().trim().min(1).max(500),
        voiceover: voiceoverSchema,
      }),
    )
    .min(4)
    .max(12)
    .refine((beats) => beats[0]?.beat === 'hook', 'the script opens on the hook'),
  /** The three ways into the promise the scriptwriter weighed; absent in scripts kept from before. */
  storylines: z
    .array(
      z.object({
        /** One sentence: who, the moment, what the product does, what they see at the end. */
        logline: z.string().trim().min(1).max(300),
        /** What sets this way in apart from the other two. */
        angle: z.string().trim().min(1).max(200),
      }),
    )
    .length(3)
    .optional(),
  /** Which of the storylines the beats tell, counted from 0. */
  chosen: z.number().int().min(0).max(2).optional(),
})
export type Script = z.infer<typeof scriptSchema>

/** A script as the scriptwriter submits it: the beats of one of three storylines it weighed. */
export const scriptDraftSchema = scriptSchema.required({ storylines: true, chosen: true })

/** At most this many physical objects in one video: each one is a render on Modal. */
export const MAX_OBJECTS = 2

/** A name the shots use for an object, also the name of its still: `object-<name>.png`. */
export const objectNameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,30}$/)

/**
 * A physical thing the story is about, such as the device the product runs on. It is designed and
 * rendered once, so every shot that shows it shows the same object.
 */
export const directedObjectSchema = z.object({
  name: objectNameSchema,
  /** What it is and what it must show, for the one still every shot uses. */
  subject: z.string().trim().min(1).max(500),
})

/** One shot of the film: what one beat of the script looks like. */
export const shotSchema = z.object({
  /** How the shot comes in. The first shot cuts in: there is nothing before it. */
  transition: z.enum(TRANSITIONS),
  /** What the viewer's eye must land on, the one thing the shot is about. */
  focus: z.string().trim().min(1).max(300),
  /** The name of the object the shot shows, one of the art direction's `objects`. */
  object: objectNameSchema.optional(),
  /** Where the film holds its picture after the line, in seconds, to reach the brief's length. */
  hold: z.number().min(0).max(4).optional(),
})

/** The prompt the score is composed from: genre, tempo, instruments and arc, without names. */
export const scorePromptSchema = z.string().trim().min(40).max(600)

/** What the art director decides: the look of the film, its objects and one shot per beat. */
export const artDirectionSchema = z
  .object({
    background: z.enum(['dark', 'light']),
    brand: brandSchema,
    objects: z.array(directedObjectSchema).max(MAX_OBJECTS).default([]),
    shots: z.array(shotSchema).min(4).max(12),
    music: scorePromptSchema,
  })
  .superRefine(({ objects, shots }, ctx) => {
    if (shots[0]?.transition !== 'cut')
      ctx.addIssue({
        code: 'custom',
        path: ['shots', 0, 'transition'],
        message: 'the first shot cuts in',
      })
    const names = new Set(objects.map((object) => object.name))
    if (names.size < objects.length)
      ctx.addIssue({ code: 'custom', path: ['objects'], message: 'two objects share a name' })
    shots.forEach((shot, i) => {
      if (shot.object && !names.has(shot.object))
        ctx.addIssue({
          code: 'custom',
          path: ['shots', i, 'object'],
          message: `shot ${i} shows "${shot.object}", which is not one of the objects`,
        })
    })
    for (const name of names)
      if (!shots.some((shot) => shot.object === name))
        ctx.addIssue({
          code: 'custom',
          path: ['objects'],
          message: `no shot shows the object "${name}"`,
        })
  })
export type ArtDirection = z.infer<typeof artDirectionSchema>

/** The art direction with the still of each of its objects. */
export const directedArtSchema = z.object({
  background: z.enum(['dark', 'light']),
  /** Absent in a storyboard directed before each product had its own look. */
  brand: brandSchema.optional(),
  objects: z.array(directedObjectSchema.extend({ file: assetNameSchema })),
  shots: z.array(shotSchema),
  /** Absent in a storyboard directed before the film had a score. */
  music: scorePromptSchema.optional(),
})
export type DirectedArt = z.infer<typeof directedArtSchema>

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
  z.object({
    decision: z.literal('revise'),
    notes: z.string().trim().min(1).max(2000),
    /**
     * The rule the notes enforce, in one sentence that holds for any film, when another film could
     * make the same mistake. The studio keeps it, and the specialists of the gate read it later.
     */
    lesson: z.string().trim().min(1).max(300).optional(),
  }),
  z.object({ decision: z.literal('reject'), notes: z.string().trim().max(2000).optional() }),
])
export type GateDecision = z.infer<typeof gateDecisionSchema>

/** What a person sends to order a video: the request without its id, which the server mints. */
export const videoOrderSchema = videoRequestFields
  .omit({ videoId: true })
  .superRefine(consistentPiece)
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

/** One video in the list: what was ordered, when, and where it is now. */
export const videoSummarySchema = videoRequestFields.extend({
  orderedAt: z.iso.datetime(),
  state: videoStatusSchema,
})
export type VideoSummary = z.infer<typeof videoSummarySchema>
