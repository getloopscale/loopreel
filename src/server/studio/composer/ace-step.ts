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
import { z } from 'zod'

import { MODAL_GPU_USD, modalSandboxUsd, paidCall } from '../../platform/spend'
import { LOUDNESS } from '../narrator/voice-track'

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
 * How many LU the second half's median short-term loudness must sit above the opening
 * quarter's. Calibrated by ear on 2026-12-22: tracks heard as good built 1.9 to 13 LU; the one
 * heard as bad and two passed over built -1.0 to 0.5.
 */
export const BUILD_MIN_LU = 1.5

export type Loudness = {
  seconds: number
  integrated: number
  truePeak: number
  range: number
  /** Short-term loudness every 100 ms. */
  shortTerm: number[]
}

function numberAfter(text: string, label: RegExp, file: string): number {
  const match = [...text.matchAll(label)].at(-1)
  const value = Number(match?.[1])
  if (!match || Number.isNaN(value))
    throw new ScoreError(`ffmpeg did not report ${label.source} for ${file}`)
  return value
}

/** Loudness of the audio in `file` (EBU R 128), with its short-term curve. */
export async function loudnessOf(file: string): Promise<Loudness> {
  const { stderr } = await run(
    'ffmpeg',
    [
      '-nostats',
      '-i',
      file,
      '-af',
      'ebur128=peak=true:metadata=1,ametadata=print:key=lavfi.r128.S',
      '-f',
      'null',
      '-',
    ],
    { maxBuffer: 256 << 20 },
  )
  const shortTerm = [...stderr.matchAll(/lavfi\.r128\.S=(-?[\d.]+|-inf)/g)].map((m) =>
    m[1] === '-inf' ? -120 : Number(m[1]),
  )
  const summary = stderr.slice(stderr.lastIndexOf('Summary:'))
  const { stdout } = await run('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'csv=p=0',
    file,
  ])
  return {
    seconds: Number(stdout.trim()),
    integrated: numberAfter(summary, /I:\s+(-?[\d.]+) LUFS/g, file),
    truePeak: numberAfter(summary, /Peak:\s+(-?[\d.]+) dBFS/g, file),
    range: numberAfter(summary, /LRA:\s+(-?[\d.]+) LU/g, file),
    shortTerm,
  }
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? -120
}

/** What makes the track in `file` unfit to score a film, measured; empty when it passes. */
export async function screenScore(
  file: string,
): Promise<{ problems: string[]; loudness: Loudness; flatFactor: number; build: number }> {
  const loudness = await loudnessOf(file)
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
  const problems: string[] = []
  if (flatFactor > CLIPPED_FLAT_FACTOR)
    problems.push(
      `the track is clipped (flat factor ${flatFactor.toFixed(1)}, limit ${CLIPPED_FLAT_FACTOR})`,
    )
  // Skip the first second, where short-term loudness is still filling its 3 s window.
  const curve = loudness.shortTerm.slice(10)
  const opening = median(curve.slice(0, Math.floor(curve.length / 4)))
  const secondHalf = median(curve.slice(Math.floor(curve.length / 2)))
  const build = secondHalf - opening
  if (build < BUILD_MIN_LU)
    problems.push(
      `the track does not build: its second half is ${build.toFixed(1)} LU above its opening, under ${BUILD_MIN_LU}`,
    )
  return { problems, loudness, flatFactor, build }
}

const FADE_IN_SECONDS = 0.3
const FADE_OUT_SECONDS = 2
const MIX_ATTEMPTS = 4

/**
 * Lays `score` under the picture of `film` into `output`: cut to the film's length with a short
 * fade in and a fade out, brought to {@link TARGET_LUFS} and held under {@link TRUE_PEAK_MAX}.
 * The gain is measured, applied, and measured again until both hold.
 */
export async function mixScore({
  film,
  score,
  effects,
  output,
}: {
  film: string
  score: string
  /** A WAV of the film's sound effects at their instants, mixed in at the score's gain. */
  effects?: string
  output: string
}) {
  const { stdout } = await run('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'csv=p=0',
    film,
  ])
  const seconds = Number(stdout.trim())
  if (!(seconds > 0)) throw new ScoreError(`cannot read the length of ${film}`)
  const work = await mkdtemp(join(tmpdir(), 'mix-'))
  try {
    const cut = join(work, 'cut.wav')
    await run('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-i',
      score,
      '-af',
      `atrim=0:${seconds},afade=t=in:d=${FADE_IN_SECONDS},afade=t=out:st=${Math.max(0, seconds - FADE_OUT_SECONDS)}:d=${FADE_OUT_SECONDS},aresample=48000`,
      cut,
    ])
    const cutLoudness = await loudnessOf(cut)
    if (cutLoudness.seconds < seconds - 0.1)
      throw new ScoreError(
        `the score is ${cutLoudness.seconds.toFixed(1)} s, shorter than the ${seconds.toFixed(1)} s film`,
      )
    // The gain is set on what the limiter will hear: loud effects over a quiet score carry most
    // of the loudness, and a gain read off the score alone would drive them into the limiter.
    let premixed = cutLoudness
    if (effects) {
      const premix = join(work, 'premix.wav')
      await run('ffmpeg', [
        '-v',
        'error',
        '-y',
        '-i',
        cut,
        '-i',
        effects,
        '-filter_complex',
        '[1:a]aformat=sample_rates=48000:channel_layouts=stereo[fx];[0:a][fx]amix=inputs=2:normalize=0:duration=first',
        premix,
      ])
      premixed = await loudnessOf(premix)
    }
    let gain = TARGET_LUFS - premixed.integrated
    let ceiling = TRUE_PEAK_MAX - 0.5
    for (let attempt = 1; attempt <= MIX_ATTEMPTS; attempt++) {
      await run('ffmpeg', [
        '-v',
        'error',
        '-y',
        '-i',
        film,
        '-i',
        cut,
        ...(effects ? ['-i', effects] : []),
        '-filter_complex',
        `${effects ? `[2:a]aformat=sample_rates=48000:channel_layouts=stereo[fx];[1:a][fx]amix=inputs=2:normalize=0:duration=first,` : '[1:a]'}volume=${gain.toFixed(2)}dB,aresample=192000,alimiter=limit=${10 ** (ceiling / 20)}:attack=2:release=60:level=disabled,aresample=48000[a]`,
        '-map',
        '0:v',
        '-map',
        '[a]',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-shortest',
        output,
      ])
      const mixed = await loudnessOf(output)
      const loudEnough = Math.abs(mixed.integrated - TARGET_LUFS) <= 0.5
      const underCeiling = mixed.truePeak <= TRUE_PEAK_MAX
      if (loudEnough && underCeiling) return mixed
      if (!loudEnough) gain += TARGET_LUFS - mixed.integrated
      if (!underCeiling) ceiling -= mixed.truePeak - TRUE_PEAK_MAX + 0.2
    }
    const last = await loudnessOf(output)
    throw new ScoreError(
      `could not mix ${score} to ${TARGET_LUFS} LUFS under ${TRUE_PEAK_MAX} dBTP in ${MIX_ATTEMPTS} attempts: last ${last.integrated} LUFS, ${last.truePeak} dBTP`,
    )
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

/** Seeds tried for every score: the same prompt always gives the same candidates. */
export const SCORE_SEEDS = [3, 11, 29, 57]

/**
 * A composer that makes one ACE-Step track per seed, screens them all and returns, as MP3, the
 * passing track that builds the most. Throws a ScoreError naming each track's fault when none
 * passes. `generate` defaults to {@link generateScores} on Modal.
 */
export function aceStepScore({
  generate,
  seeds = SCORE_SEEDS,
}: {
  generate: (request: ScoreRequest, signal?: AbortSignal) => Promise<GeneratedScore[]>
  seeds?: number[]
}): (prompt: string, seconds: number, signal?: AbortSignal) => Promise<Uint8Array> {
  return async (prompt, seconds, signal) => {
    const tracks = await generate({ caption: captionFor(prompt), seconds, seeds }, signal)
    const work = await mkdtemp(join(tmpdir(), 'score-'))
    try {
      const screened = []
      for (const track of tracks) {
        const file = join(work, `score-${track.seed}.wav`)
        await writeFile(file, track.wav)
        screened.push({ seed: track.seed, file, ...(await screenScore(file)) })
      }
      const best = screened
        .filter((track) => track.problems.length === 0)
        .sort((a, b) => b.build - a.build)[0]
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
