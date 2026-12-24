/**
 * The film's score: instrumental tracks made by ACE-Step 1.5 in a Modal GPU sandbox, screened
 * for the faults heard in practice, and laid under the picture at broadcast-style loudness.
 *
 * ACE-Step's code and weights are MIT and pinned to the commits reviewed on 2026-12-22. The
 * sandbox image downloads them while it is built; the sandbox that generates runs with no
 * network and no credentials, and only the audio comes back.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

import {
  type EphemeralModalSpec,
  type ModalClientLike,
  withEphemeralModalSandbox,
} from 'loopzero-sandbox-modal'
import type { SpendLedger } from 'loopzero-sdk-budget'
import { type LoudnessMeasure, measureLoudness, mixToLoudness } from 'loopzero-sdk-tools/media'
import { z } from 'zod'

import { MODAL_GPU_USD, modalSandboxUsd, paidCall } from '../../platform/spend'
import { LOUDNESS } from '../narrator/voice-track'
import { MAX_STRETCH, measureTempo, TempoError } from './tempo'

const run = promisify(execFile)

export class ScoreError extends Error {
  override name = 'ScoreError'
}

const ACE_STEP_COMMIT = '2e59c9d00d62c86ddb3d3b779203a20663f001f7'
const ACE_STEP_WEIGHTS = 'ACE-Music/Ace-Step1.5'
const ACE_STEP_WEIGHTS_REVISION = '19671f406d603126926c1b7e2adc169acbcade22'

/** The Modal app every score sandbox belongs to. */
export const SCORE_APP = 'loopreel-scores'

const LIFETIME_MS = 40 * 60_000
const GENERATE_TIMEOUT_MS = 30 * 60_000
const SCORE_GPU = 'L4'

export const SCORE_SANDBOX: EphemeralModalSpec = {
  app: SCORE_APP,
  image: {
    from: 'python:3.11-slim-bookworm@sha256:239247b4474bd06f64928957080b8b3f0e6b889288c1d1c9cbe77ad489628254',
    commands: [
      'RUN apt-get update && apt-get install -y --no-install-recommends git ffmpeg libsndfile1 && rm -rf /var/lib/apt/lists/*',
      'RUN pip install --no-cache-dir uv==0.9.5',
      `RUN git clone https://github.com/ace-step/ACE-Step-1.5 /opt/ace && git -C /opt/ace -c advice.detachedHead=false checkout ${ACE_STEP_COMMIT}`,
      // uv.lock pins every dependency and its hash.
      'RUN cd /opt/ace && uv sync --frozen --no-dev',
      `RUN /opt/ace/.venv/bin/python -c "from huggingface_hub import snapshot_download; snapshot_download('${ACE_STEP_WEIGHTS}', revision='${ACE_STEP_WEIGHTS_REVISION}', local_dir='/opt/ace/checkpoints')"`,
      'ENV HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 ACESTEP_CHECKPOINTS_DIR=/opt/ace/checkpoints',
      'RUN mkdir -p /work',
    ],
  },
  gpu: SCORE_GPU,
  cpu: 4,
  memoryMiB: 16384,
  lifetimeMs: LIFETIME_MS,
  workdir: '/work',
  network: 'blocked',
}

const GENERATOR = resolve(process.env.LOOPREEL_ASSETS_DIR ?? 'assets', 'film', 'score', 'score.py')

/** ACE-Step reads captions under 512 characters. */
export const CAPTION_MAX = 511

/**
 * The art director's music prompt as an ACE-Step caption. The studio allows prompts up to 600
 * characters, so a longer one is cut after its last whole sentence that fits.
 */
export function captionFor(prompt: string): string {
  const text = prompt.trim()
  if (text.length <= CAPTION_MAX) return text
  const head = text.slice(0, CAPTION_MAX)
  const end = head.lastIndexOf('. ')
  return end > 0 ? head.slice(0, end + 1) : head
}

export const scoreRequestSchema = z.object({
  /** What the music sounds like, in ACE-Step's caption style. */
  caption: z.string().min(10).max(CAPTION_MAX),
  /** Left out, ACE-Step picks the tempo. */
  bpm: z.number().int().min(60).max(180).optional(),
  seconds: z.number().min(10).max(120),
  /** One track per seed; the same seed and caption give the same track. */
  seeds: z.array(z.number().int().nonnegative()).min(1).max(6),
})
export type ScoreRequest = z.infer<typeof scoreRequestSchema>

const sandboxUsd = (seconds: number) =>
  modalSandboxUsd(seconds, SCORE_SANDBOX.cpu ?? 1, SCORE_SANDBOX.memoryMiB ?? 1024) +
  seconds * MODAL_GPU_USD[SCORE_GPU]

export type GeneratedScore = { seed: number; wav: Buffer }

/**
 * Generates one instrumental WAV per seed. The sandbox's whole lifetime is reserved under
 * Modal's monthly cap first, and what it ran is recorded after, success or not.
 */
export async function generateScores(
  request: ScoreRequest,
  {
    client,
    ledger,
    signal,
    tags,
    now = Date.now,
  }: {
    client: ModalClientLike
    ledger: SpendLedger
    signal?: AbortSignal
    tags?: Record<string, string>
    now?: () => number
  },
): Promise<GeneratedScore[]> {
  const spec = scoreRequestSchema.parse(request)
  const generator = await readFile(GENERATOR)
  const started = now()
  const elapsed = () => (now() - started) / 1000
  return paidCall(
    ledger,
    {
      provider: 'modal',
      worstUsd: sandboxUsd(LIFETIME_MS / 1000),
      tags: { ...tags, stage: 'score' },
      costOfFailure: () => sandboxUsd(elapsed()),
    },
    async () => {
      const scores = await withEphemeralModalSandbox(
        SCORE_SANDBOX,
        async (sandbox) => {
          await sandbox.uploadFile('/work/score.py', generator)
          await sandbox.uploadFile('/work/score.json', JSON.stringify(spec))
          const ran = await sandbox.execute(
            '/opt/ace/.venv/bin/python /work/score.py /work/score.json',
            {
              timeoutMs: GENERATE_TIMEOUT_MS,
            },
          )
          if (ran.timedOut)
            throw new ScoreError(
              `ACE-Step did not finish within ${GENERATE_TIMEOUT_MS / 60_000} minutes`,
            )
          if (ran.exitCode !== 0) {
            const tail = `${ran.stdout}\n${ran.stderr}`.trim().split('\n').slice(-15).join('\n')
            throw new ScoreError(`ACE-Step exited with ${ran.exitCode}:\n${tail}`)
          }
          const out: GeneratedScore[] = []
          for (const seed of spec.seeds) {
            const wav = Buffer.from(
              await sandbox.readFileBytes(`/work/out/score-${seed}.wav`, { maxBytes: 64 << 20 }),
            )
            if (wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE')
              throw new ScoreError(`the track for seed ${seed} is not a WAV file`)
            out.push({ seed, wav })
          }
          return out
        },
        { client, signal },
      )
      return { result: scores, costUsd: sandboxUsd(elapsed()) }
    },
  )
}

/** The mix is brought to the same loudness as the narrated films. */
export const TARGET_LUFS = LOUDNESS.integrated
export const TRUE_PEAK_MAX = LOUDNESS.truePeak
/**
 * astats' flat factor above which a track is audibly clipped. Calibrated on the first three
 * ACE-Step tracks: the one heard as distorted measured 16.6, the two kept 0 and 5.4.
 */
export const CLIPPED_FLAT_FACTOR = 10
/**
 * The least mean spectral centroid, in Hz, a score may have: under it the track sounds muffled.
 * Anthropic's 45 launch films measure 1698 Hz at their 10th percentile and 2346 Hz at the median;
 * the warm piano scores of LoopReel's first app films, which Paulo heard as lifeless next to them,
 * measured 1181 to 1477 Hz, and the one he chose of four bright candidates on 2026-12-23, 3420 Hz.
 * A starting value, to tune against his next choices.
 */
export const BRIGHTNESS_MIN_HZ = 2000
/**
 * The most loudness range (EBU R 128 LRA) a score may have: above it the track swells from a
 * quiet opening instead of carrying the film from its first second. Anthropic's films measure 5.1
 * LU at the median and 7.5 at the 75th percentile; the score Paulo chose measured 8.6, the
 * swelling ones he heard as lifeless 14.4 to 19.8. A starting value, like the one above.
 */
export const RANGE_MAX_LU = 9

function numberAfter(text: string, label: RegExp, file: string): number {
  const match = [...text.matchAll(label)].at(-1)
  const value = Number(match?.[1])
  if (!match || Number.isNaN(value))
    throw new ScoreError(`ffmpeg did not report ${label.source} for ${file}`)
  return value
}

async function secondsOf(file: string): Promise<number> {
  const { stdout } = await run('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'csv=p=0',
    file,
  ])
  const seconds = Number(stdout.trim())
  if (!(seconds > 0)) throw new ScoreError(`cannot read the length of ${file}`)
  return seconds
}

/** The mean spectral centroid of `file` in Hz, over the windows that hold any sound. */
export async function brightnessOf(file: string): Promise<number> {
  const { stdout } = await run(
    'ffmpeg',
    [
      '-v',
      'error',
      '-i',
      file,
      '-ac',
      '1',
      '-ar',
      '44100',
      '-af',
      // No `measure=centroid`: ffmpeg 5, as in Debian 12, measures every statistic and has no such option.
      'aspectralstats=win_size=1024:overlap=0,ametadata=print:file=-',
      '-f',
      'null',
      '-',
    ],
    { maxBuffer: 1 << 26 },
  )
  const centroids = [...stdout.matchAll(/aspectralstats\.1\.centroid=([-\d.eE+]+)/g)]
    .map((match) => Number(match[1]))
    .filter((value) => Number.isFinite(value) && value > 0)
  if (centroids.length === 0) throw new ScoreError(`ffmpeg measured no sound in ${file}`)
  return centroids.reduce((sum, value) => sum + value, 0) / centroids.length
}

/** What makes the track in `file` unfit to score a film, measured; empty when it passes. */
export async function screenScore(file: string): Promise<{
  problems: string[]
  loudness: LoudnessMeasure
  flatFactor: number
  brightnessHz: number
  rangeLu: number
}> {
  const loudness = await measureLoudness(file)
  const { stderr } = await run('ffmpeg', [
    '-nostats',
    '-i',
    file,
    '-af',
    'astats=metadata=0:measure_overall=Flat_factor:measure_perchannel=none',
    '-f',
    'null',
    '-',
  ])
  const flatFactor = numberAfter(stderr, /Flat factor:\s+(-?[\d.]+)/g, file)
  const brightnessHz = await brightnessOf(file)
  const rangeLu = loudness.rangeLu
  const problems: string[] = []
  if (flatFactor > CLIPPED_FLAT_FACTOR)
    problems.push(
      `the track is clipped (flat factor ${flatFactor.toFixed(1)}, limit ${CLIPPED_FLAT_FACTOR})`,
    )
  if (brightnessHz < BRIGHTNESS_MIN_HZ)
    problems.push(
      `the track is dark: its spectral centroid is ${Math.round(brightnessHz)} Hz, under ${BRIGHTNESS_MIN_HZ}`,
    )
  if (rangeLu > RANGE_MAX_LU)
    problems.push(
      `the track swells instead of holding its energy: its loudness range is ${rangeLu.toFixed(1)} LU, over ${RANGE_MAX_LU}`,
    )
  return { problems, loudness, flatFactor, brightnessHz, rangeLu }
}

const FADE_IN_SECONDS = 0.3
const FADE_OUT_SECONDS = 2
const MIX_ATTEMPTS = 4

/**
 * Lays `score` under the picture of `film` into `output`: cut to the film's length with a short
 * fade in and a fade out, brought to {@link TARGET_LUFS} and held under {@link TRUE_PEAK_MAX}.
 * The mix is measured again once encoded to AAC, which can take loudness away (it cuts the highest
 * frequencies) and raise peaks; the mix is redone aiming off by what was lost, or under a lower
 * ceiling.
 */
export async function mixScore({
  film,
  score,
  effects,
  output,
  withoutMusic,
}: {
  film: string
  score: string
  /** A WAV of the film's sound effects at their instants, mixed in at the score's gain. */
  effects?: string
  output: string
  /**
   * Where to write the film with its effects and no score, each effect as loud as in `output`,
   * for an editor who lays their own music under it. Needs `effects`.
   */
  withoutMusic?: string
}): Promise<LoudnessMeasure> {
  if (withoutMusic && !effects)
    throw new ScoreError(`a film without music needs its effects track; none was given for ${film}`)
  const seconds = await secondsOf(film)
  const scoreSeconds = await secondsOf(score)
  if (scoreSeconds < seconds - 0.1)
    throw new ScoreError(
      `the score is ${scoreSeconds.toFixed(1)} s, shorter than the ${seconds.toFixed(1)} s film`,
    )
  const work = await mkdtemp(join(tmpdir(), 'mix-'))
  try {
    const mix = join(work, 'mix.wav')
    // Aimed at by the WAV; moved by what the encoder takes away, measured on the delivered file.
    let target = TARGET_LUFS
    let ceiling = TRUE_PEAK_MAX - 0.5
    let mixed: LoudnessMeasure | undefined
    for (let attempt = 1; attempt <= MIX_ATTEMPTS; attempt++) {
      const wav = await mixToLoudness({
        tracks: [
          { file: score, fadeInSeconds: FADE_IN_SECONDS, fadeOutSeconds: FADE_OUT_SECONDS },
          ...(effects ? [{ file: effects }] : []),
        ],
        duration: seconds,
        output: mix,
        targetLufs: target,
        truePeakMax: ceiling,
      })
      await run('ffmpeg', [
        '-v',
        'error',
        '-y',
        '-i',
        film,
        '-i',
        mix,
        '-map',
        '0:v',
        '-map',
        '1:a',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-shortest',
        output,
      ])
      mixed = await measureLoudness(output)
      const loudEnough = Math.abs(mixed.integratedLufs - TARGET_LUFS) <= 0.5
      const underCeiling = mixed.truePeakDbtp <= TRUE_PEAK_MAX
      if (loudEnough && underCeiling) {
        if (withoutMusic && effects)
          await effectsAlone({
            film,
            score,
            effects,
            seconds,
            mixLufs: wav.integratedLufs,
            output: withoutMusic,
            work,
          })
        return mixed
      }
      target += TARGET_LUFS - mixed.integratedLufs
      if (!underCeiling) ceiling -= mixed.truePeakDbtp - TRUE_PEAK_MAX + 0.2
    }
    throw new ScoreError(
      `could not mix ${score} to ${TARGET_LUFS} LUFS under ${TRUE_PEAK_MAX} dBTP once encoded, in ${MIX_ATTEMPTS} attempts: last ${mixed?.integratedLufs} LUFS, ${mixed?.truePeakDbtp} dBTP`,
    )
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

/**
 * Writes `film` with `effects` alone into `output`, at the one gain the mix set on the sum of the
 * score and the effects: that gain is the mix's loudness, `mixLufs`, less the loudness of the plain
 * sum. Lowered by any true peak over {@link TRUE_PEAK_MAX} once encoded, since the mix's limiter
 * is not there to catch it.
 */
async function effectsAlone({
  film,
  score,
  effects,
  seconds,
  mixLufs,
  output,
  work,
}: {
  film: string
  score: string
  effects: string
  seconds: number
  mixLufs: number
  output: string
  work: string
}): Promise<void> {
  const sum = join(work, 'sum.wav')
  const fadeOut = Math.max(0, seconds - FADE_OUT_SECONDS)
  // prettier-ignore
  await run('ffmpeg', ['-v', 'error', '-y', '-i', score, '-i', effects, '-filter_complex',
    `[0:a]aformat=sample_rates=48000:channel_layouts=stereo,afade=t=in:d=${FADE_IN_SECONDS},afade=t=out:st=${fadeOut}:d=${FADE_OUT_SECONDS}[s];[1:a]aformat=sample_rates=48000:channel_layouts=stereo[e];[s][e]amix=inputs=2:normalize=0:duration=longest,atrim=0:${seconds}[a]`,
    '-map', '[a]', '-c:a', 'pcm_f32le', sum])
  let gainDb = mixLufs - (await measureLoudness(sum)).integratedLufs
  for (let attempt = 1; attempt <= MIX_ATTEMPTS; attempt++) {
    // prettier-ignore
    await run('ffmpeg', ['-v', 'error', '-y', '-i', film, '-i', effects, '-filter_complex',
      `[1:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=${gainDb.toFixed(2)}dB,apad,atrim=0:${seconds}[a]`,
      '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', output])
    const peak = (await measureLoudness(output)).truePeakDbtp
    if (peak <= TRUE_PEAK_MAX) return
    gainDb -= peak - TRUE_PEAK_MAX + 0.2
  }
  throw new ScoreError(
    `could not keep the effects of ${film} under ${TRUE_PEAK_MAX} dBTP without the score in ${MIX_ATTEMPTS} attempts`,
  )
}

/** Why the track in `file` cannot be fitted to `bpm`: too far from it, or no beat to measure. */
async function tempoProblems(file: string, bpm: number): Promise<string[]> {
  try {
    const measured = await measureTempo(file, bpm)
    return Math.abs(bpm / measured.bpm - 1) > MAX_STRETCH
      ? [`the track runs at ${measured.bpm} BPM, too far from the film's ${bpm} BPM to fit`]
      : []
  } catch (error) {
    if (error instanceof TempoError)
      return [`the track has no beat to lay on the film's ${bpm} BPM`]
    throw error
  }
}

/** Seeds tried for every score: the same prompt always gives the same candidates. */
export const SCORE_SEEDS = [3, 11, 29, 57]

/**
 * A composer that makes one ACE-Step track per seed, screens them all and returns, as MP3, the
 * brightest passing track. Throws a ScoreError naming each track's fault when none
 * passes. `generate` defaults to {@link generateScores} on Modal.
 */
export function aceStepScore({
  generate,
  seeds = SCORE_SEEDS,
}: {
  generate: (request: ScoreRequest, signal?: AbortSignal) => Promise<GeneratedScore[]>
  seeds?: number[]
}): (prompt: string, seconds: number, signal?: AbortSignal, bpm?: number) => Promise<Uint8Array> {
  return async (prompt, seconds, signal, bpm) => {
    const tracks = await generate(
      { caption: captionFor(prompt), seconds, seeds, ...(bpm !== undefined ? { bpm } : {}) },
      signal,
    )
    const work = await mkdtemp(join(tmpdir(), 'score-'))
    try {
      const screened = []
      for (const track of tracks) {
        const file = join(work, `score-${track.seed}.wav`)
        await writeFile(file, track.wav)
        const screen = await screenScore(file)
        if (bpm !== undefined) screen.problems.push(...(await tempoProblems(file, bpm)))
        screened.push({ seed: track.seed, file, ...screen })
      }
      const best = screened
        .filter((track) => track.problems.length === 0)
        .sort((a, b) => b.brightnessHz - a.brightnessHz)[0]
      if (!best)
        throw new ScoreError(
          `no score passed the screen:\n${screened.map((t) => `- seed ${t.seed}: ${t.problems.join('; ')}`).join('\n')}`,
        )
      const mp3 = join(work, 'score.mp3')
      await run('ffmpeg', [
        '-v',
        'error',
        '-y',
        '-i',
        best.file,
        '-c:a',
        'libmp3lame',
        '-b:a',
        '192k',
        mp3,
      ])
      return new Uint8Array(await readFile(mp3))
    } finally {
      await rm(work, { recursive: true, force: true })
    }
  }
}
