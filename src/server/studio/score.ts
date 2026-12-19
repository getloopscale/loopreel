/**
 * The score: one instrumental track under the whole film, composed by ElevenLabs' music model from
 * the art director's prompt, paid for under ElevenLabs' monthly cap and kept with the video's files
 * so a film rendered again does not pay for it twice.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { createElevenLabsMusicGenerator } from 'loopzero-sdk-tools/media-generation'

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
  const audio = await deps.compose(video.prompt, seconds, signal)
  await writeWhole(file, Buffer.from(audio))
  await writeWhole(join(dir, SCORE_ORDER), Buffer.from(order))
  return file
}
