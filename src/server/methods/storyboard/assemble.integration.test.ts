import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { beforeAll, describe, expect, it } from 'vitest'

import { timelineSchema } from '../../../shared/timeline'
import { assembleFilm, probeDelivery } from './assemble'

const run = promisify(execFile)

const timeline = timelineSchema.parse({
  fps: 30,
  duration: 4,
  chapters: [
    { title: 'Ask', start: 0, end: 2, transition: 'cut', mark: 1 },
    { title: 'Answer', start: 2, end: 4, transition: 'fade', mark: 3 },
  ],
  takes: [
    { start: 0.5, end: 1.8, text: 'No LoopStudio, basta pedir.' },
    { start: 2.2, end: 3.8, text: 'Essa é a Lia.' },
  ],
})

/**
 * The enabled flag of the subtitle track, read straight from the bytes: the `tkhd` of the `trak`
 * whose handler is a text handler.
 */
function subtitleTrackFlags(file: Buffer): number {
  for (let at = file.indexOf('trak'); at !== -1; at = file.indexOf('trak', at + 4)) {
    const size = file.readUInt32BE(at - 4)
    const trak = file.subarray(at - 4, at - 4 + size)
    const hdlr = trak.indexOf('hdlr')
    const handler = trak.toString('latin1', hdlr + 12, hdlr + 16)
    if (!['sbtl', 'subt', 'text'].includes(handler)) continue
    return trak[trak.indexOf('tkhd') + 4 + 3]
  }
  throw new Error('no subtitle track')
}

let dir: string
let output: string

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'loopreel-assemble-'))
  // prettier-ignore
  await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=4',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'video.mp4')])
  for (const [name, hz] of [
    ['narrated', 440],
    ['music', 220],
  ] as const)
    await run('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=${hz}:duration=4`,
      '-ac',
      '2',
      join(dir, `${name}.wav`),
    ])
  output = join(dir, 'out', 'film.mp4')
  await assembleFilm(
    {
      video: join(dir, 'video.mp4'),
      narrated: join(dir, 'narrated.wav'),
      music: join(dir, 'music.wav'),
      cues: [
        { start: 0.48, end: 1.9, text: 'No LoopStudio, basta pedir.' },
        { start: 2.18, end: 3.2, text: 'Essa é a Lia.' },
      ],
      timeline,
      language: 'pt-BR',
      title: 'LoopReel test',
      comment: 'Synthetic voice. Made-up data.',
    },
    output,
    { width: 1920, height: 1080, fps: 30, frames: 120 },
  )
}, 120_000)

describe('assembleFilm', { timeout: 60_000 }, () => {
  it('delivers two audio tracks, off-by-default subtitles and the chapters', async () => {
    expect(
      await probeDelivery(output, {
        width: 1920,
        height: 1080,
        fps: 30,
        frames: 120,
        chapters: 2,
        language: 'pt-BR',
        audioTracks: 2,
      }),
    ).toEqual([])
  })

  it('turns the subtitle track off in its header, where players look', async () => {
    expect(subtitleTrackFlags(await readFile(output)) & 1).toBe(0)
  })

  it('leaves only the delivered file in the folder', async () => {
    expect(await readdir(join(dir, 'out'))).toEqual(['film.mp4'])
  })

  it('delivers a film narrated over silence with one audio track', async () => {
    const narrationOnly = join(dir, 'out', 'narration-only.mp4')
    await assembleFilm(
      {
        video: join(dir, 'video.mp4'),
        narrated: join(dir, 'narrated.wav'),
        cues: [{ start: 0.48, end: 1.9, text: 'Essa é a Lia.' }],
        timeline,
        language: 'pt-BR',
        title: 'LoopReel test',
        comment: 'Synthetic voice. Made-up data.',
      },
      narrationOnly,
      { width: 1920, height: 1080, fps: 30, frames: 120 },
    )
    expect(
      await probeDelivery(narrationOnly, {
        width: 1920,
        height: 1080,
        fps: 30,
        frames: 120,
        chapters: 2,
        language: 'pt-BR',
        audioTracks: 1,
      }),
    ).toEqual([])
  })
})

describe('probeDelivery', { timeout: 60_000 }, () => {
  it('names what a plain render lacks', async () => {
    const problems = await probeDelivery(join(dir, 'video.mp4'), {
      width: 1920,
      height: 1080,
      fps: 30,
      frames: 120,
      chapters: 2,
      language: 'pt-BR',
      audioTracks: 2,
    })
    expect(problems).toEqual(
      expect.arrayContaining([
        '0 audio tracks, expected 2',
        'expected one mov_text subtitle track',
        '0 chapters, expected 2',
      ]),
    )
  })
})
