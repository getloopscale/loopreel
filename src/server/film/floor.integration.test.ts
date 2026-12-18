import { execFile } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { describe, expect, it } from 'vitest'

import { measureFilm } from './floor'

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
