/**
 * The tempo of a score, and fitting a score to the film's tempo. A generated track never holds
 * the tempo it was asked for exactly (ACE-Step asked for 112 BPM gave 114.5), and 2 % off drifts
 * almost a second over a 45 s film, so the track is measured, stretched to the film's tempo and cut
 * at the start until a beat falls on 0 s. Then every multiple of the beat length is a beat.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** The slowest and fastest tempo a film is cut to: a pulse that drives without rushing the cuts. */
export const TEMPO_MIN_BPM = 96
export const TEMPO_MAX_BPM = 132

export class TempoError extends Error {
  override name = 'TempoError'
}

const RATE = 22_050
/** Samples between two onset measures: about 2.9 ms. */
const HOP = 64
/** Samples each onset measure looks at. */
const WINDOW = 512
/** The tempos a track is first searched over, every half beat a minute. */
const COARSE_MIN_BPM = 60
const COARSE_MAX_BPM = 180
const COARSE_STEP_BPM = 0.5
/**
 * How far the onsets are blurred for the coarse search, in hops (about 23 ms): half a beat a
 * minute off drifts that far from the beats over 20 s.
 */
const COARSE_BLUR_HOPS = 8
/** How far the onsets are blurred for the fine search, in hops: real drums are not exact. */
const FINE_BLUR_HOPS = 2
/** A tempo whose grid lands within this share of the strongest is as likely the beat. */
const CLOSE_SCORE_SHARE = 0.9
/** The step of the search around the coarse tempo. */
const FINE_STEP_BPM = 0.01
/**
 * The most a track is sped up or slowed down to reach the film's tempo, as a share. A stretch
 * this small leaves pitch and timbre unheard; past it the track is refused.
 */
export const MAX_STRETCH = 0.06

async function samplesOf(file: string): Promise<Float32Array> {
  const { stdout } = await run(
    'ffmpeg',
    ['-v', 'error', '-nostdin', '-i', file, '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'],
    { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 },
  )
  return new Float32Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.byteLength / 4))
}

/**
 * How strongly something starts at each hop: the rise of the window's loudness, and of its high
 * end, where drums and plucks start. Index `i` stands for the instant the window ends.
 */
function onsetStrength(x: Float32Array): Float64Array {
  const count = Math.max(0, Math.floor((x.length - WINDOW) / HOP))
  const strength = new Float64Array(count)
  let lastLow = 0
  let lastHigh = 0
  for (let f = 0; f < count; f++) {
    let low = 0
    let high = 0
    let previous = x[f * HOP] ?? 0
    for (let i = f * HOP; i < f * HOP + WINDOW; i++) {
      const v = x[i] ?? 0
      low += v * v
      high += (v - previous) ** 2
      previous = v
    }
    const lowDb = Math.log(1e-9 + low)
    const highDb = Math.log(1e-9 + high)
    if (f > 0) strength[f] = Math.max(0, lowDb - lastLow) + Math.max(0, highDb - lastHigh)
    lastLow = lowDb
    lastHigh = highDb
  }
  return strength
}

/**
 * `strength` blurred over about `spread` hops each side, so a grid a little off the tempo still
 * meets the beats it drifts past.
 */
function blurred(strength: Float64Array, spread: number): Float64Array {
  const weights: number[] = []
  for (let d = -3 * spread; d <= 3 * spread; d++) weights.push(Math.exp(-0.5 * (d / spread) ** 2))
  const out = new Float64Array(strength.length)
  for (let i = 0; i < strength.length; i++) {
    let sum = 0
    for (let k = 0; k < weights.length; k++)
      sum += (weights[k] ?? 0) * (strength[i + k - 3 * spread] ?? 0)
    out[i] = sum
  }
  return out
}

/** The onset strength at fractional hop `at`, read between the two hops around it. */
function strengthAt(strength: Float64Array, at: number): number {
  const i = Math.floor(at)
  const w = at - i
  return (1 - w) * (strength[i] ?? 0) + w * (strength[i + 1] ?? 0)
}

/** The mean onset strength on the beats of the grid of `period` hops starting at hop `phase`. */
function gridStrength(strength: Float64Array, period: number, phase: number): number {
  let sum = 0
  let beats = 0
  for (let at = phase; at < strength.length - 1; at += period) {
    sum += strengthAt(strength, at)
    beats++
  }
  return beats > 0 ? sum / beats : 0
}

/** The grid among `bpms` whose beats carry the most onset strength, its phase tried every `phaseStep` hops. */
function bestGrid(
  strength: Float64Array,
  bpms: Iterable<number>,
  phaseStep: number,
): { bpm: number; phase: number; score: number } {
  const hopsPerSecond = RATE / HOP
  let best = { bpm: 0, phase: 0, score: -1 }
  for (const bpm of bpms) {
    const period = (60 / bpm) * hopsPerSecond
    for (let phase = 0; phase < period; phase += phaseStep) {
      const score = gridStrength(strength, period, phase)
      if (score > best.score) best = { bpm, phase, score }
    }
  }
  return best
}

function* steps(from: number, to: number, step: number): Generator<number> {
  for (let i = 0; from + i * step <= to + 1e-9; i++) yield from + i * step
}

const toSeconds = (phase: number) => (phase * HOP + WINDOW) / RATE

/** `bpm` moved by octaves to the octave around `nearBpm`. */
function inOctaveOf(bpm: number, nearBpm: number): number {
  let octave = bpm
  while (octave < nearBpm / Math.SQRT2) octave *= 2
  while (octave >= nearBpm * Math.SQRT2) octave /= 2
  return octave
}

/**
 * The tempo of a track from how strongly each tempo's best grid lands on its onsets, moved to the
 * octave around `nearBpm`. A pulse two thirds as fast as the beat can land on as many onsets as
 * the beat, so of the tempos within {@link CLOSE_SCORE_SHARE} of the strongest, the one nearest
 * `nearBpm` is taken.
 */
export function chooseTempo(
  scores: readonly { bpm: number; score: number }[],
  nearBpm: number,
): number {
  const strongest = Math.max(...scores.map((entry) => entry.score))
  if (!(strongest > 0)) throw new TempoError('no tempo lands on any onset')
  const distance = (bpm: number) => Math.abs(Math.log2(inOctaveOf(bpm, nearBpm) / nearBpm))
  const close = scores.filter((entry) => entry.score >= strongest * CLOSE_SCORE_SHARE)
  const chosen = close.reduce((best, entry) =>
    distance(entry.bpm) < distance(best.bpm) ? entry : best,
  )
  return inOctaveOf(chosen.bpm, nearBpm)
}

/**
 * The tempo of `file`, to a hundredth of a beat a minute, and the instant of its first beat: the
 * grid of beats whose instants carry the most onset strength. Half and double a tempo carry the
 * same beats, so the tempo is given in the octave nearest `nearBpm`.
 */
export async function measureTempo(
  file: string,
  nearBpm: number,
): Promise<{ bpm: number; firstBeat: number }> {
  const strength = onsetStrength(await samplesOf(file))
  const coarseStrength = blurred(strength, COARSE_BLUR_HOPS)
  const scores = [...steps(COARSE_MIN_BPM, COARSE_MAX_BPM, COARSE_STEP_BPM)].map((bpm) => ({
    bpm,
    score: bestGrid(coarseStrength, [bpm], 2).score,
  }))
  const octave = chooseTempo(scores, nearBpm)
  const fine = bestGrid(
    blurred(strength, FINE_BLUR_HOPS),
    steps(octave - COARSE_STEP_BPM * 2, octave + COARSE_STEP_BPM * 2, FINE_STEP_BPM),
    1,
  )
  return { bpm: Math.round(fine.bpm * 100) / 100, firstBeat: toSeconds(fine.phase) }
}

/** The instant of the first beat of `file`, whose tempo is known to be `bpm`. */
async function firstBeatAt(file: string, bpm: number): Promise<number> {
  const strength = blurred(onsetStrength(await samplesOf(file)), FINE_BLUR_HOPS)
  return toSeconds(bestGrid(strength, [bpm], 1).phase)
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
  return Number(stdout)
}

/**
 * Writes `output`, `file` brought to `bpm` and cut at the start so a beat falls on 0 s: then a
 * beat falls on every multiple of 60 / `bpm` seconds. Throws a TempoError when the track is more
 * than {@link MAX_STRETCH} off the tempo, or too short, once fitted, for a film of `seconds`.
 */
export async function fitScoreToTempo({
  file,
  bpm,
  seconds,
  output,
}: {
  file: string
  bpm: number
  seconds: number
  output: string
}): Promise<{ measuredBpm: number; trimSeconds: number }> {
  const measured = await measureTempo(file, bpm)
  const speed = bpm / measured.bpm
  if (Math.abs(speed - 1) > MAX_STRETCH)
    throw new TempoError(
      `${file} runs at ${measured.bpm} BPM, more than ${MAX_STRETCH * 100} % from the film's ${bpm} BPM`,
    )
  // The stretch shifts the track by a few milliseconds, so its first beat is measured after it.
  const stretched = await mkdtemp(join(tmpdir(), 'tempo-'))
  try {
    const sped = join(stretched, 'stretched.wav')
    // prettier-ignore
    await run('ffmpeg', ['-v', 'error', '-y', '-nostdin', '-i', file, '-af', `atempo=${speed.toFixed(6)}`, sped])
    const trimSeconds = (await firstBeatAt(sped, bpm)) % (60 / bpm)
    const fitted = (await secondsOf(sped)) - trimSeconds
    if (fitted < seconds)
      throw new TempoError(
        `${file} lasts ${fitted.toFixed(2)} s at ${bpm} BPM, shorter than the ${seconds} s film`,
      )
    // prettier-ignore
    await run('ffmpeg', ['-v', 'error', '-y', '-nostdin', '-i', sped, '-af', `atrim=start=${trimSeconds.toFixed(6)},asetpts=PTS-STARTPTS`, output])
    return { measuredBpm: measured.bpm, trimSeconds }
  } finally {
    await rm(stretched, { recursive: true, force: true })
  }
}
