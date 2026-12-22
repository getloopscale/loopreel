import { join } from 'node:path'

import { spendGate } from 'loopzero-sdk-budget'
import type { StepContext } from 'loopzero-sdk/workflow'
import {
  createCachedSpeech,
  createElevenLabsTimedSpeechSynthesizer,
  createFileSpeechCache,
  type SpokenBatch,
} from 'loopzero-sdk-tools/voice'

import { narrationOf, type VideoLanguage } from '../../../shared/video'
import type { NarrationResult, VideoState } from '../../production/workflow'
import { capOf, spendLedger } from '../../platform/spend'
import { videoDirOf, writeWhole } from '../../production/video-files'
import { MissingScriptError } from '../team/stage-errors'

/**
 * ElevenLabs' list price for text to speech, read on elevenlabs.io/pricing/api on 2026-12-14 (the
 * figure LoopGTM uses for the same account).
 */
export const DEFAULT_USD_PER_THOUSAND_CHARS = 0.08

/**
 * The voice LoopReel narrates with unless `LOOPREEL_VOICE_ID` names another: "Daniel", a steady
 * broadcaster from the ElevenLabs library, which the multilingual model also speaks in Portuguese.
 */
export const DEFAULT_VOICE_ID = 'onwK4e9ZLuTAKqWW03F9'
export const DEFAULT_SPEECH_MODEL = 'eleven_multilingual_v2'

export class NarrationSettingsError extends Error {
  override name = 'NarrationSettingsError'
}

/** The narration would cost more than what is left of ElevenLabs' monthly cap. */
export class NarrationOverCapError extends Error {
  override name = 'NarrationOverCapError'
  constructor(
    readonly videoId: string,
    readonly language: VideoLanguage,
    readonly costUsd: number,
  ) {
    super(
      `the ${language} narration of video ${videoId} would cost ${costUsd.toFixed(4)} USD, more than what is left of ElevenLabs' monthly cap`,
    )
  }
}

/** The voice came back without the time of its words, which the film is timed by. */
export class NarrationAlignmentError extends Error {
  override name = 'NarrationAlignmentError'
}

export type NarrationSettings = {
  apiKey: string
  /** `ELEVENLABS_BASE_URL`, such as a regional endpoint; ElevenLabs' public API when absent. */
  baseUrl?: string
  voiceId: string
  modelId: string
  usdPerThousandChars: number
}

/** ElevenLabs' settings, from `ELEVENLABS_API_KEY` and the optional `LOOPREEL_VOICE_ID`, `ELEVENLABS_TTS_MODEL` and `ELEVENLABS_USD_PER_1K_CHARS`. */
export function narrationSettings(env: NodeJS.ProcessEnv = process.env): NarrationSettings {
  const apiKey = env.ELEVENLABS_API_KEY?.trim()
  if (!apiKey)
    throw new NarrationSettingsError('ELEVENLABS_API_KEY is not set, so no video can be narrated')
  const price = env.ELEVENLABS_USD_PER_1K_CHARS?.trim()
  const usdPerThousandChars = price ? Number(price) : DEFAULT_USD_PER_THOUSAND_CHARS
  if (!Number.isFinite(usdPerThousandChars) || usdPerThousandChars <= 0)
    throw new NarrationSettingsError(
      `ELEVENLABS_USD_PER_1K_CHARS is "${price}", not a price in USD`,
    )
  const baseUrl = env.ELEVENLABS_BASE_URL?.trim()
  return {
    apiKey,
    ...(baseUrl ? { baseUrl } : {}),
    voiceId: env.LOOPREEL_VOICE_ID?.trim() || DEFAULT_VOICE_ID,
    modelId: env.ELEVENLABS_TTS_MODEL?.trim() || DEFAULT_SPEECH_MODEL,
    usdPerThousandChars,
  }
}

/** Speaks lines in order; each one is paid for once, under the cap. */
export type Speak = (lines: readonly string[], signal?: AbortSignal) => Promise<SpokenBatch>

let speech: Speak | undefined

/**
 * Speech from ElevenLabs with the time of each word, kept in `LOOPREEL_SPEECH_DIR` (default
 * `.data/speech`) so a line said again costs nothing, and its price reserved under ElevenLabs'
 * monthly cap before the call.
 */
export function elevenLabsSpeech(env: NodeJS.ProcessEnv = process.env): Speak {
  if (speech) return speech
  const settings = narrationSettings(env)
  const cached = createCachedSpeech({
    synthesize: createElevenLabsTimedSpeechSynthesizer({
      apiKey: settings.apiKey,
      ...(settings.baseUrl ? { baseUrl: settings.baseUrl } : {}),
      voiceId: settings.voiceId,
      modelId: settings.modelId,
      outputFormat: 'mp3_44100_128',
    }),
    cache: createFileSpeechCache(env.LOOPREEL_SPEECH_DIR ?? '.data/speech'),
    identity: [settings.modelId, settings.voiceId, 'mp3_44100_128'],
    price: (text) => (text.length / 1000) * settings.usdPerThousandChars,
    spend: spendGate(spendLedger(env), {
      key: 'elevenlabs',
      ...capOf('elevenlabs', env),
      tags: { stage: 'narration' },
    }),
  })
  speech = (lines, signal) => cached.speakAll(lines, signal ? { signal } : {})
  return speech
}

/** The file of one spoken line of a video. */
export const voiceFile = (language: VideoLanguage, line: number) => `voice-${language}-${line}.mp3`

/**
 * Voice: says the voice-over of every beat in `language`, keeps each line's audio with the video's
 * files, and records how long each one is spoken, measured on the voice itself, which times the
 * film.
 */
/** The shortest a line of words holds on screen, however short it is. */
export const MIN_READING_SECONDS = 2

/** How long a line on screen holds so it can be read: a second, plus a second for every 2.5 words. */
export function readingSeconds(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length
  return Math.max(MIN_READING_SECONDS, 1 + words / 2.5)
}

/**
 * What a line of words on screen holds past its reading: the words leave and the camera moves in
 * on the element the shot is about, so the dense screen is seen up close.
 */
export const CLOSE_UP_SECONDS = 1.5

export async function narrate(
  deps: { speak: Speak; videoDir?: string },
  state: VideoState,
  language: VideoLanguage,
  ctx: Pick<StepContext, 'signal'>,
): Promise<NarrationResult> {
  const { script, request } = state
  if (!script) throw new MissingScriptError(request.videoId, 'narration')
  const lines = script.beats.map((beat) => beat.voiceover[language])
  // A film told in words on screen has no voice: each line holds as long as it takes to read.
  if (narrationOf(request) === 'none')
    return {
      language,
      lines: lines.map((text) => ({ text, seconds: readingSeconds(text) + CLOSE_UP_SECONDS })),
    }
  const batch = await deps.speak(lines, ctx.signal)
  if (batch.status === 'over_cap')
    throw new NarrationOverCapError(request.videoId, language, batch.costUsd)
  const dir = videoDirOf(request.videoId, deps.videoDir)
  const spoken = []
  for (const [i, line] of batch.lines.entries()) {
    if (!(line.durationSeconds > 0))
      throw new NarrationAlignmentError(
        `ElevenLabs aligned nothing of line ${i} of the ${language} narration of video ${request.videoId}`,
      )
    const file = voiceFile(language, i)
    await writeWhole(join(dir, file), line.audio)
    spoken.push({ text: lines[i] ?? '', file, seconds: line.durationSeconds })
  }
  return { language, lines: spoken }
}
