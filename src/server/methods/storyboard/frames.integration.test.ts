import { execFile } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { describe, expect, it } from 'vitest'

import { stripAt, stripTimes } from './frames'

const run = promisify(execFile)

describe('stripTimes', () => {
  it('preserves an early mark without sending the reviewer backwards in time', () => {
    const times = stripTimes(0, 7.4, 0.86)
    expect(times).toContain(0.86)
    expect(times).toEqual([...new Set(times)].sort((a, b) => a - b))
    expect(times.at(-1)).toBeGreaterThan(7)
  })

  it('uses four distinct moments even when the mark lands at two thirds', () => {
    expect(new Set(stripTimes(10, 16, 14)).size).toBe(4)
  })

  it('takes a shot just in, at a third, at two thirds and at its mark', () => {
    expect(stripTimes(10, 16, 15)).toEqual([10.48, 12, 14, 15])
  })
})

describe('stripAt', { timeout: 120_000 }, () => {
  it('writes four frames of the film as one 2 x 2 picture', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'loopreel-strip-'))
    const film = join(dir, 'film.mp4')
    // prettier-ignore
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=30:d=4', '-pix_fmt', 'yuv420p', film])

    await stripAt(film, [0.5, 1, 2, 3], join(dir, 'strip.jpg'))

    const { stdout } = await run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'stream=width,height',
      '-of',
      'csv=p=0',
      join(dir, 'strip.jpg'),
    ])
    expect(stdout.trim()).toBe('1920,1080')
  })
})
