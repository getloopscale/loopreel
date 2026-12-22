import { execFile } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { describe, expect, it } from 'vitest'

import {
  AuthoredFilmError,
  measureAuthoredFilm,
  openAuthoredFilm,
  paintCost,
  renderAuthoredFilm,
} from './authored'

const run = promisify(execFile)

/**
 * A film written the way the film author writes one: a page that draws any instant from `t`
 * alone, declares itself in `window.FILM` and says when it is ready. A square crosses the frame
 * and its label shows the language the page was opened in.
 */
function page(options: { duration?: number; ready?: boolean; fetches?: boolean } = {}): string {
  const { duration = 2, ready = true, fetches = false } = options
  return `<!DOCTYPE html><html><body style="margin:0;background:#101010">
<div id="box" style="position:absolute;top:440px;width:200px;height:200px;background:#ff6a3d"></div>
<div id="lang" style="position:absolute;top:40px;left:40px;color:#fff;font:40px sans-serif"></div>
<script>
const lang = new URLSearchParams(location.search).get('lang') || 'en-US';
document.getElementById('lang').textContent = lang;
window.FILM = { duration: ${duration}, fps: 60 };
window.seek = t => { document.getElementById('box').style.left = (t / ${duration}) * 1720 + 'px'; };
${fetches ? "fetch('https://example.com/beacon').catch(() => {});" : ''}
${ready ? 'window.seek(0); window.READY = true;' : ''}
</script></body></html>`
}

async function filmDir(html: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'authored-'))
  await writeFile(join(dir, 'index.html'), html)
  return dir
}

describe('an authored film', () => {
  it('draws the same picture for an instant whatever was drawn before it', async () => {
    const dir = await filmDir(page())
    const film = await openAuthoredFilm(join(dir, 'index.html'))
    try {
      const direct = await film.frame(0.5)
      await film.frame(1.8)
      const after = await film.frame(0.5)
      expect(after.equals(direct)).toBe(true)
      expect((await film.frame(1.5)).equals(direct)).toBe(false)
    } finally {
      await film.close()
    }
  }, 120_000)

  it('opens in the language it is asked for', async () => {
    const dir = await filmDir(page())
    const english = await openAuthoredFilm(join(dir, 'index.html'), 'en-US')
    const portuguese = await openAuthoredFilm(join(dir, 'index.html'), 'pt-BR')
    try {
      expect((await english.frame(1)).equals(await portuguese.frame(1))).toBe(false)
    } finally {
      await english.close()
      await portuguese.close()
    }
  }, 120_000)

  it('refuses a page that never says it is ready', async () => {
    const dir = await filmDir(page({ ready: false }))
    await expect(openAuthoredFilm(join(dir, 'index.html'), undefined, 2_000)).rejects.toThrow(
      AuthoredFilmError,
    )
  }, 120_000)

  it('refuses a page whose declared length is out of range', async () => {
    const dir = await filmDir(page({ duration: 400 }))
    await expect(openAuthoredFilm(join(dir, 'index.html'))).rejects.toThrow(/duration 400/)
  }, 120_000)

  it('reaches nothing outside its own folder', async () => {
    const dir = await filmDir(page({ fetches: true }))
    const film = await openAuthoredFilm(join(dir, 'index.html'))
    try {
      expect(film.blockedRequests()).toContain('https://example.com/beacon')
    } finally {
      await film.close()
    }
  }, 120_000)

  it('keeps fast moving text in one piece instead of drawing it as separate copies', async () => {
    // A thin letter crossing at 40 px a frame: blurred over the whole frame, its four samples
    // would land 10 px apart, wider than its stroke, and read as four letters.
    const dir = await filmDir(`<!DOCTYPE html><html><body style="margin:0;background:#000">
<div id="l" style="position:absolute;top:500px;color:#fff;font:40px sans-serif;line-height:40px">I</div>
<script>
window.FILM = { duration: 1.5, fps: 60 };
window.seek = t => { document.getElementById('l').style.left = (100 + t * 2400) + 'px'; };
window.seek(0); window.READY = true;
</script></body></html>`)
    const output = join(dir, 'film.mp4')
    await renderAuthoredFilm(join(dir, 'index.html'), output, { workers: 2, samples: 4 })
    const { stdout } = await run(
      'ffmpeg',
      ['-v', 'error', '-i', output, '-vf', 'crop=1920:2:0:520,format=gray', '-f', 'rawvideo', '-'],
      { encoding: 'buffer', maxBuffer: 1 << 24 },
    )
    const broken: number[] = []
    for (let frame = 5; frame < 40; frame++) {
      const row = stdout.subarray(frame * 3840, frame * 3840 + 1920)
      let pieces = 0
      for (let x = 0; x < row.length; x++) if (row[x] > 24 && !(row[x - 1] > 24)) pieces++
      if (pieces > 1) broken.push(frame)
    }
    expect(broken).toEqual([])
  }, 120_000)

  it('renders every frame at 60 fps, split across workers, with motion blur', async () => {
    const dir = await filmDir(page())
    const output = join(dir, 'film.mp4')
    await renderAuthoredFilm(join(dir, 'index.html'), output, { workers: 2, samples: 2 })
    const { stdout } = await run('ffprobe', [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-count_frames',
      '-show_entries',
      'stream=width,height,r_frame_rate,nb_read_frames',
      '-of',
      'json',
      output,
    ])
    const [stream] = JSON.parse(stdout).streams
    expect(stream).toMatchObject({ width: 1920, height: 1080, r_frame_rate: '60/1' })
    expect(Number(stream.nb_read_frames)).toBe(120)
    expect((await readFile(output)).length).toBeGreaterThan(0)
  }, 300_000)

  it('times how long a frame takes to paint, with and without filters', async () => {
    const plain = await filmDir(page())
    const blurred = await filmDir(
      page().replace('background:#ff6a3d"', 'background:#ff6a3d;filter:blur(40px)"'),
    )
    const cheap = await paintCost(join(plain, 'index.html'))
    const costly = await paintCost(join(blurred, 'index.html'))
    expect(cheap.filteredElements).toBe(0)
    expect(costly.filteredElements).toBe(1)
    expect(cheap.msPerFrame).toBeGreaterThan(0)
    expect(costly.msPerFrameWithoutFilters).toBeGreaterThan(0)
  }, 300_000)

  it('measures a film that keeps moving as never still', async () => {
    const dir = await filmDir(page({ duration: 3 }))
    const output = join(dir, 'film.mp4')
    await renderAuthoredFilm(join(dir, 'index.html'), output, { workers: 2, samples: 1 })
    const measure = await measureAuthoredFilm(output)
    expect(measure).toMatchObject({ stillShare: 0, longestStill: 0, blackRuns: 0 })
    expect(measure.seconds).toBeCloseTo(3, 1)
  }, 300_000)

  it('measures a film whose picture never changes as still throughout', async () => {
    const dir = await filmDir(page({ duration: 3 }).replace("+ 'px'; };", "* 0 + 'px'; };"))
    const output = join(dir, 'film.mp4')
    await renderAuthoredFilm(join(dir, 'index.html'), output, { workers: 2, samples: 1 })
    const measure = await measureAuthoredFilm(output)
    expect(measure.stillShare).toBe(1)
    expect(measure.longestStill).toBeGreaterThanOrEqual(2.6)
  }, 300_000)

  it('counts a black stretch inside the film but not a fade at its ends', async () => {
    const dark = (from: number, to: number) => `(t >= ${from} && t < ${to})`
    const html = page({ duration: 4 }).replace(
      'window.seek = t => {',
      `window.seek = t => { document.body.style.visibility = (${dark(0, 0.4)} || ${dark(1.5, 2.1)}) ? 'hidden' : 'visible';`,
    )
    const dir = await filmDir(html.replace('background:#101010', 'background:#000'))
    const output = join(dir, 'film.mp4')
    await renderAuthoredFilm(join(dir, 'index.html'), output, { workers: 2, samples: 1 })
    expect((await measureAuthoredFilm(output)).blackRuns).toBe(1)
  }, 300_000)
})
