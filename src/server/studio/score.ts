/**
 * The score: one instrumental track under the whole film, composed by ElevenLabs' music model from
 * the art director's prompt, paid for under ElevenLabs' monthly cap and kept with the video's files
 * so a film rendered again does not pay for it twice.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  createElevenLabsMusicGenerator,
  MediaGenerationFailure,
} from 'loopzero-sdk-tools/media-generation'

import { videoDirOf, writeWhole } from '../video-files'
import { paidCall, spendLedger } from '../spend'
import { narrationSettings } from './narration'

/** ElevenLabs' music price on every plan, read from elevenlabs.io/pricing/api on 2026-12-18. */
export const DEFAULT_USD_PER_MUSIC_MINUTE = 0.15

/** The music model; `music_v1`, the API's default, is retired on 2027-01-31. */
export const SCORE_MODEL = 'music_v2_5'

/** The shortest and longest track the music API makes, in seconds. */
export const SCORE_SECONDS = { min: 3, max: 600 } as const

export class ScoreSettingsError extends Error {
  override name = 'ScoreSettingsError'
}

/** Composes `seconds` of instrumental music from `prompt`; the MP3 bytes. */
export type ComposeScore = (
  prompt: string,
  seconds: number,
  signal?: AbortSignal,
) => Promise<Uint8Array>

/** The price of `seconds` of music. */
export const scoreUsd = (seconds: number, usdPerMinute = DEFAULT_USD_PER_MUSIC_MINUTE) =>
  (seconds / 60) * usdPerMinute

let composer: ComposeScore | undefined

/** Music from ElevenLabs, from `ELEVENLABS_API_KEY` and the optional `ELEVENLABS_USD_PER_MUSIC_MINUTE`. */
export function elevenLabsScore(env: NodeJS.ProcessEnv = process.env): ComposeScore {
  if (composer) return composer
  const { apiKey, baseUrl } = narrationSettings(env)
  const price = env.ELEVENLABS_USD_PER_MUSIC_MINUTE?.trim()
  const usdPerMinute = price ? Number(price) : DEFAULT_USD_PER_MUSIC_MINUTE
  if (!Number.isFinite(usdPerMinute) || usdPerMinute < 0)
    throw new ScoreSettingsError(
      `ELEVENLABS_USD_PER_MUSIC_MINUTE is "${price}", not a price in USD`,
    )
  const generate = createElevenLabsMusicGenerator({
    apiKey,
    ...(baseUrl ? { baseUrl } : {}),
    modelId: SCORE_MODEL,
    timeoutMs: 300_000,
    requestTimeoutMs: 280_000,
  })
  const ledger = spendLedger(env)
  composer = (prompt, seconds, signal) =>
    paidCall(
      ledger,
      {
        provider: 'elevenlabs',
        worstUsd: scoreUsd(seconds, usdPerMinute),
        tags: { stage: 'score' },
        // A track that failed is not billed.
        costOfFailure: () => 0,
      },
      async () => {
        const music = await generate(
          { prompt, instrumental: true, durationSeconds: seconds, format: 'mp3' },
          signal ? { signal } : {},
        )
        return { result: music.audio, costUsd: scoreUsd(seconds, usdPerMinute) }
      },
    )
  return composer
}

/**
 * A plain prompt for a film's score, for when the music model refuses the art director's. ElevenLabs
 * refused an innocent one ("felt piano, muted upright bass, brushed snare") as copyrighted material,
 * and the film failed at its storyboard. A plainer score beats no film.
 */
export const NEUTRAL_SCORE_PROMPT = (seconds: number) =>
  `A ${seconds}-second instrumental underscore for a software product film: warm piano and soft pads over a steady, light pulse, building gently and ending on one resolved chord. No vocals.`

/**
 * The prompt to compose from after the music model refused `error`'s, or `undefined` when the
 * failure is not a refusal of the prompt itself. The model's own suggestion comes first, since it is
 * a prompt the model accepts; without one, the neutral prompt.
 */
const promptAfterRefusal = (error: unknown, seconds: number) => {
  if (!(error instanceof MediaGenerationFailure) || error.code !== 'invalid_request')
    return undefined
  const { provider_status, provider_message, provider_prompt_suggestion } = error.detail
  const refused =
    provider_status === 'bad_prompt' ||
    /bad_prompt|Terms of Service/.test(String(provider_message ?? ''))
  if (!refused) return undefined
  const suggested =
    typeof provider_prompt_suggestion === 'string' ? provider_prompt_suggestion.trim() : ''
  return suggested || NEUTRAL_SCORE_PROMPT(seconds)
}

/** The score of a video, and what it was composed from. */
export const SCORE_FILE = 'score.mp3'
const SCORE_ORDER = 'score.json'

/**
 * The score of a video at `seconds` long, as the path of its file. The track is composed once per
 * prompt and length: a film rendered again with the same art direction reuses it.
 */
export async function scoreOf(
  deps: { compose: ComposeScore; videoDir?: string },
  video: { videoId: string; prompt: string; seconds: number },
  signal?: AbortSignal,
): Promise<string> {
  const seconds = Math.min(SCORE_SECONDS.max, Math.max(SCORE_SECONDS.min, Math.ceil(video.seconds)))
  const dir = videoDirOf(video.videoId, deps.videoDir)
  const file = join(dir, SCORE_FILE)
  const order = JSON.stringify({ prompt: video.prompt, seconds })
  const kept = await readFile(join(dir, SCORE_ORDER), 'utf8').catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  })
  if (kept === order) return file
  const audio = await deps.compose(video.prompt, seconds, signal).catch((error: unknown) => {
    const prompt = promptAfterRefusal(error, seconds)
    if (prompt === undefined) throw error
    return deps.compose(prompt, seconds, signal)
  })
  await writeWhole(file, Buffer.from(audio))
  await writeWhole(join(dir, SCORE_ORDER), Buffer.from(order))
  return file
}
