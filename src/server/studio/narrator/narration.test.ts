import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { SpokenBatch } from 'loopzero-sdk-tools/voice'
import { describe, expect, it } from 'vitest'

import type { VideoState } from '../../production/workflow'
import { sampleScript } from '../../production/sample-stages'
import {
  DEFAULT_VOICE_ID,
  narrate,
  NarrationAlignmentError,
  NarrationOverCapError,
  narrationSettings,
  readingSeconds,
  CLOSE_UP_SECONDS,
  MIN_READING_SECONDS,
  type Speak,
} from './narration'

const ctx = { signal: new AbortController().signal }

const state = (): VideoState => ({
  request: {
    videoId: randomUUID(),
    kind: 'demo',
    productName: 'Acme Queue',
    brief: 'Show the approval queue.',
    autopilot: true,
  },
  script: sampleScript,
  decisions: [],
})

/** Speech that says each line in one second per 15 characters. */
function fakeSpeech() {
  const asked: string[][] = []
  const speak: Speak = async (lines) => {
    asked.push([...lines])
    const batch: SpokenBatch = {
      status: 'spoken',
      lines: lines.map((line) => ({
        audio: new TextEncoder().encode(`mp3 of ${line}`),
        mimeType: 'audio/mpeg',
        words: [],
        durationSeconds: line.length / 15,
        cached: false,
      })),
    }
    return batch
  }
  return { speak, asked }
}

describe('narrate', () => {
  it("says every beat's line in the language asked and keeps each one's audio", async () => {
    const speech = fakeSpeech()
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-voice-'))
    const video = state()
    const narration = await narrate({ speak: speech.speak, videoDir }, video, 'pt-BR', ctx)
    const lines = sampleScript.beats.map((beat) => beat.voiceover['pt-BR'])
    expect(speech.asked).toEqual([lines])
    expect(narration.language).toBe('pt-BR')
    expect(narration.lines.map((line) => line.file)).toEqual(
      lines.map((_, i) => `voice-pt-BR-${i}.mp3`),
    )
    expect(narration.lines[0]?.seconds).toBeCloseTo((lines[0]?.length ?? 0) / 15, 9)
    const first = await readFile(join(videoDir, video.request.videoId, 'voice-pt-BR-0.mp3'), 'utf8')
    expect(first).toBe(`mp3 of ${lines[0]}`)
  })

  it('speaks nothing for a film told in words on screen, and times each line to be read', async () => {
    const speech = fakeSpeech()
    const video = state()
    const silent: VideoState = { ...video, request: { ...video.request, narration: 'none' } }

    const narration = await narrate({ speak: speech.speak }, silent, 'en-US', ctx)

    expect(speech.asked).toEqual([])
    const first = sampleScript.beats[0]?.voiceover['en-US'] ?? ''
    expect(narration.lines[0]).toEqual({
      text: first,
      seconds: readingSeconds(first) + CLOSE_UP_SECONDS,
    })
  })

  it('stops, naming the cost, when the narration does not fit under the cap', async () => {
    const speak: Speak = async () => ({ status: 'over_cap', costUsd: 0.21 })
    await expect(narrate({ speak }, state(), 'en-US', ctx)).rejects.toThrow(NarrationOverCapError)
  })

  it('refuses a line the voice came back without timing for', async () => {
    const speak: Speak = async (lines) => ({
      status: 'spoken',
      lines: lines.map(() => ({
        audio: new Uint8Array([1]),
        mimeType: 'audio/mpeg',
        words: [],
        durationSeconds: 0,
        cached: true,
      })),
    })
    await expect(narrate({ speak }, state(), 'en-US', ctx)).rejects.toThrow(NarrationAlignmentError)
  })
})

describe('narrationSettings', () => {
  it('needs the ElevenLabs key', () => {
    expect(() => narrationSettings({})).toThrow('ELEVENLABS_API_KEY is not set')
  })

  it("defaults to Daniel on the multilingual model at ElevenLabs' list price", () => {
    expect(narrationSettings({ ELEVENLABS_API_KEY: 'k' })).toEqual({
      apiKey: 'k',
      voiceId: DEFAULT_VOICE_ID,
      modelId: 'eleven_multilingual_v2',
      usdPerThousandChars: 0.08,
    })
  })

  it('refuses a price that is not one', () => {
    expect(() =>
      narrationSettings({ ELEVENLABS_API_KEY: 'k', ELEVENLABS_USD_PER_1K_CHARS: 'free' }),
    ).toThrow('ELEVENLABS_USD_PER_1K_CHARS is "free", not a price in USD')
  })
})

describe('readingSeconds', () => {
  it('gives a line on screen a second plus a second for every 2.5 words', () => {
    expect(readingSeconds('Fast track your way')).toBeCloseTo(1 + 4 / 2.5, 9)
  })

  it('keeps even a single word on screen long enough to land', () => {
    expect(readingSeconds('Claude')).toBe(MIN_READING_SECONDS)
  })
})
