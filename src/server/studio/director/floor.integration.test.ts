import { execFile } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { describe, expect, it } from 'vitest'

import { sceneSchema } from '../../../shared/scene'
import { timelineSchema } from '../../../shared/timeline'
import { composeFilm } from '../../methods/storyboard/compose'
import { measureFilm } from './floor'
import { renderFilm, writeComposition } from '../../methods/storyboard/render'

const run = promisify(execFile)

describe('measureFilm', { timeout: 120_000 }, () => {
  it('finds a black second, tells the dark surface from black and measures the narrated track', async () => {
    const file = join(await mkdtemp(join(tmpdir(), 'loopreel-floor-')), 'film.mp4')
    // prettier-ignore
    await run('ffmpeg', [
      '-v', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=black:s=320x180:r=30:d=1',
      '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=2',
      '-f', 'lavfi', '-i', 'color=0x111415:s=320x180:r=30:d=7',
      '-f', 'lavfi', '-i', 'sine=f=440:d=10:sample_rate=48000',
      '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]',
      '-map', '[v]', '-map', '3:a', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2',
      file,
    ])

    const measure = await measureFilm(file)

    expect(measure.black).toEqual([{ start: 0, end: 1 }])
    expect(measure.frozen).toEqual([{ start: 3, end: Number.POSITIVE_INFINITY }])
    expect(measure.loudness.integrated).toBeCloseTo(-21.8, 0)
  })
})

describe('a held shot', { timeout: 300_000 }, () => {
  it('never freezes on screen, however long it stays after it settles', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'loopreel-held-'))
    const held = timelineSchema.parse({
      fps: 30,
      duration: 10,
      chapters: [{ title: 'Held', start: 0, end: 10, transition: 'cut', mark: 2 }],
      takes: [],
    })
    const scene = sceneSchema.parse({
      primitives: [
        { kind: 'panel', x: 260, y: 240, width: 1400, height: 600, at: 0 },
        {
          kind: 'words',
          text: 'Held for ten seconds',
          x: 960,
          y: 480,
          size: 96,
          align: 'center',
          at: 0.2,
        },
      ],
    })
    await writeComposition(dir, composeFilm(held, [scene], '16:9'))
    const picture = join(dir, 'picture.mp4')
    await renderFilm(dir, picture, { fps: 30, duration: 10, ratio: '16:9' })
    // The measure reads a film's sound too; this one only needs a silent track.
    const output = join(dir, 'film.mp4')
    // prettier-ignore
    await run('ffmpeg', [
      '-v', 'error', '-y', '-i', picture,
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
      '-shortest', '-c:v', 'copy', '-c:a', 'aac', output,
    ])

    const measure = await measureFilm(output)

    expect(measure.frozen).toEqual([])
  })
})
