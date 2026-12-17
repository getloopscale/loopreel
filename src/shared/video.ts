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
 * caller can follow and approve the video with it.
 */
export const videoRequestSchema = z.object({
  videoId: z.uuid(),
  kind: videoKindSchema,
  productName: z.string().trim().min(1).max(120),
  brief: z.string().trim().min(1).max(4000),
})
export type VideoRequest = z.infer<typeof videoRequestSchema>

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
