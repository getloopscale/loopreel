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
  framePops,
  renderAuthoredFilm,
  sceneJumps,
  stillsToPdf,
} from '../src'

const run = promisify(execFile)

/**
 * A film written the way the film author writes one: a page that draws any instant from `t`
 * alone, declares itself in `window.FILM` and says when it is ready. A square crosses the frame
 * and its label shows the language the page was opened in.
 */
function page(
  options: {
    duration?: number
    ready?: boolean
    fetches?: boolean
    size?: { width: number; height: number }
  } = {},
): string {
  const { duration = 2, ready = true, fetches = false, size } = options
  return `<!DOCTYPE html><html><body style="margin:0;background:#101010">
<div id="box" style="position:absolute;top:440px;width:200px;height:200px;background:#ff6a3d"></div>
<div id="lang" style="position:absolute;top:40px;left:40px;color:#fff;font:40px sans-serif"></div>
<script>
const lang = new URLSearchParams(location.search).get('lang') || 'en-US';
document.getElementById('lang').textContent = lang;
window.FILM = { duration: ${duration}, fps: 60${size ? `, width: ${size.width}, height: ${size.height}` : ''} };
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
  it('draws a page at the size it declares, such as a 4:5 carousel', async () => {
    const dir = await filmDir(page({ size: { width: 1080, height: 1350 } }))

    const film = await openAuthoredFilm(join(dir, 'index.html'))
    try {
      const png = await film.frame(0.5)

      expect({ width: film.width, height: film.height }).toEqual({ width: 1080, height: 1350 })
      expect({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) }).toEqual({
        width: 1080,
        height: 1350,
      })
    } finally {
      await film.close()
    }
  }, 120_000)

  it('captures one region of the frame at its own size', async () => {
    const dir = await filmDir(page())

    const film = await openAuthoredFilm(join(dir, 'index.html'))
    try {
      await film.frame(0)
      const png = await film.capture({ x: 0, y: 440, width: 200, height: 100 })
      const pixel = join(dir, 'pixel.rgb')
      await writeFile(join(dir, 'region.png'), png)
      // prettier-ignore
      await run('ffmpeg', ['-v', 'error', '-y', '-i', join(dir, 'region.png'), '-vf', 'crop=1:1:100:50', '-f', 'rawvideo', '-pix_fmt', 'rgb24', pixel])

      expect({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) }).toEqual({
        width: 200,
        height: 100,
      })
      expect([...(await readFile(pixel))]).toEqual([255, 106, 61])
    } finally {
      await film.close()
    }
  }, 120_000)

  it('draws a page that declares no size at 1920x1080', async () => {
    const dir = await filmDir(page())

    const film = await openAuthoredFilm(join(dir, 'index.html'))
    try {
      const png = await film.frame(0.5)

      expect({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) }).toEqual({
        width: 1920,
        height: 1080,
      })
    } finally {
      await film.close()
    }
  }, 120_000)

  it('refuses a page whose size no format uses', async () => {
    const dir = await filmDir(page({ size: { width: 1000, height: 1350 } }))

    await expect(openAuthoredFilm(join(dir, 'index.html'))).rejects.toThrow(/1000x1350/)
  }, 120_000)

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

  it('draws the same picture in every page it opens, chance and clock included', async () => {
    const dir = await filmDir(
      page().replace(
        'window.FILM = {',
        "document.getElementById('box').style.top = Math.round(Math.random() * 600) + 'px';\n" +
          "document.getElementById('box').style.width = (100 + (Date.now() % 997)) + 'px';\nwindow.FILM = {",
      ),
    )

    const first = await openAuthoredFilm(join(dir, 'index.html'))
    const firstFrame = await first.frame(1).finally(() => first.close())
    const second = await openAuthoredFilm(join(dir, 'index.html'))
    const secondFrame = await second.frame(1).finally(() => second.close())

    expect(secondFrame.equals(firstFrame)).toBe(true)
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

  it('draws an image the page carries inline as a data URL', async () => {
    const dot = encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#00ff00"/></svg>',
    )
    // A layer over the whole frame, the way the film kit draws a texture.
    const html = page().replace(
      '<div id="box"',
      `<div style="position:absolute;inset:0;background-image:url('data:image/svg+xml,${dot}')"></div>\n<div id="box"`,
    )
    const dir = await filmDir(html)
    const film = await openAuthoredFilm(join(dir, 'index.html'))
    try {
      const still = join(dir, 'still.png')
      await writeFile(still, await film.frame(0))
      const corner = join(dir, 'corner.rgb')
      await run('ffmpeg', [
        '-v',
        'error',
        '-y',
        '-i',
        still,
        '-vf',
        'crop=8:8:1:1,scale=1:1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        corner,
      ])
      expect(film.blockedRequests()).toEqual([])
      expect([...(await readFile(corner))]).toEqual([0, 255, 0])
    } finally {
      await film.close()
    }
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
    await renderAuthoredFilm(join(dir, 'index.html'), output, { workers: 2 })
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

  /** Two rows of the film's frames, as gray levels, read straight from the delivered file. */
  async function rowsOf(output: string, y: number): Promise<Buffer> {
    const { stdout } = await run(
      'ffmpeg',
      ['-v', 'error', '-i', output, '-vf', `crop=1920:2:0:${y},format=gray`, '-f', 'rawvideo', '-'],
      { encoding: 'buffer', maxBuffer: 1 << 25 },
    )
    return stdout
  }
  const rowAt = (rows: Buffer, frame: number) => rows.subarray(frame * 3840, frame * 3840 + 1920)
  /** Where a row's leading edge starts to light up and where it is fully lit. */
  const rampOf = (row: Buffer) => ({
    start: row.findIndex((v) => v > 12),
    end: row.findIndex((v) => v > 243),
  })
  const piecesOf = (row: Buffer) => [...row].filter((v, x) => v > 12 && !(row[x - 1]! > 12)).length

  /** A film of 1.5 s on black whose body is `html`, and whose `seek` runs `move` with `t`. */
  const film = (
    html: string,
    move: string,
  ) => `<!DOCTYPE html><html><body style="margin:0;background:#000">
${html}
<script>
window.FILM = { duration: 1.5, fps: 60 };
window.seek = t => { ${move} };
window.seek(0); window.READY = true;
</script></body></html>`
  const BAR =
    '<div id="bar" style="position:absolute;top:400px;left:0;width:300px;height:300px;background:#fff"></div>'
  // 2400 px a second is 40 px a frame: with the shutter open the whole frame, a 40 px ramp.
  const crossing = (speed: number) =>
    film(
      BAR,
      `document.getElementById('bar').style.transform = 'translateX(' + (100 + t * ${speed}) + 'px)'`,
    )
  const OPEN = { workers: 2, motionBlur: { shutterAngle: 360 } }

  it('blurs a fast shape into one continuous streak as long as its travel in a frame', async () => {
    const dir = await filmDir(crossing(2400))
    const output = join(dir, 'film.mp4')

    await renderAuthoredFilm(join(dir, 'index.html'), output, OPEN)

    const row = rowAt(await rowsOf(output, 550), 30)
    const { start, end } = rampOf(row)
    expect(piecesOf(row)).toBe(1)
    expect(end - start).toBeGreaterThan(30)
    expect(end - start).toBeLessThan(50)
  }, 300_000)

  it('captures each frame once, whatever moves in it', async () => {
    const dir = await filmDir(crossing(2400))

    const stats = await renderAuthoredFilm(join(dir, 'index.html'), join(dir, 'film.mp4'), OPEN)

    expect(stats).toMatchObject({ frames: 90, captures: 90 })
  }, 300_000)

  it('keeps a shape that holds still sharp while another one moves', async () => {
    const dir = await filmDir(
      film(
        `${BAR}<div id="still" style="position:absolute;top:400px;left:1500px;width:200px;height:300px;background:#fff"></div>`,
        `document.getElementById('bar').style.transform = 'translateX(' + (100 + t * 2400) + 'px)'`,
      ),
    )
    const output = join(dir, 'film.mp4')

    await renderAuthoredFilm(join(dir, 'index.html'), output, OPEN)

    const row = rowAt(await rowsOf(output, 550), 30).subarray(1400)
    const { start, end } = rampOf(row)
    expect(end - start).toBeLessThanOrEqual(2)
  }, 300_000)

  it('streaks a shape carried by a moving parent once, not once for each', async () => {
    // The parent moves 40 px a frame and the bar rides it without moving inside it.
    const dir = await filmDir(
      film(
        `<div id="world" style="position:absolute;inset:0">${BAR}</div>`,
        `document.getElementById('world').style.transform = 'translateX(' + (100 + t * 2400) + 'px)'`,
      ),
    )
    const output = join(dir, 'film.mp4')

    await renderAuthoredFilm(join(dir, 'index.html'), output, OPEN)

    const { start, end } = rampOf(rowAt(await rowsOf(output, 550), 30))
    expect(end - start).toBeGreaterThan(30)
    expect(end - start).toBeLessThan(50)
  }, 300_000)

  it('measures the streak on screen when a zoomed camera carries the shape', async () => {
    // The camera doubles everything; the bar moves 20 px a frame inside it, 40 px on screen.
    const dir = await filmDir(
      film(
        `<div id="camera" style="position:absolute;left:0;top:0;width:960px;height:540px;transform-origin:0 0;transform:scale(2)"><div id="bar" style="position:absolute;top:200px;left:0;width:150px;height:150px;background:#fff"></div></div>`,
        `document.getElementById('bar').style.transform = 'translateX(' + (50 + t * 1200) + 'px)'`,
      ),
    )
    const output = join(dir, 'film.mp4')

    await renderAuthoredFilm(join(dir, 'index.html'), output, OPEN)

    const { start, end } = rampOf(rowAt(await rowsOf(output, 550), 30))
    expect(end - start).toBeGreaterThan(30)
    expect(end - start).toBeLessThan(50)
  }, 300_000)

  it('keeps sharp a shape that jumps to a new place inside the shutter', async () => {
    // A line pushed down by a new one jumps 60 px at once: that is a cut, not motion.
    const dir = await filmDir(
      film(
        BAR,
        `document.getElementById('bar').style.transform = 'translateX(' + (t < 0.5 + 1 / 240 ? 100 : 160) + 'px)'`,
      ),
    )
    const output = join(dir, 'film.mp4')

    await renderAuthoredFilm(join(dir, 'index.html'), output, OPEN)

    const { start, end } = rampOf(rowAt(await rowsOf(output, 550), 30))
    expect(end - start).toBeLessThanOrEqual(2)
  }, 300_000)

  it('keeps sharp a text whose words change without moving', async () => {
    // The text grows to the right by 40 px a frame; its left edge, where it is anchored, stays.
    const dir = await filmDir(
      film(
        '<div id="field" style="position:absolute;top:400px;left:100px;height:300px;background:#fff"></div>',
        `document.getElementById('field').style.width = (300 + t * 2400) + 'px'`,
      ),
    )
    const output = join(dir, 'film.mp4')

    await renderAuthoredFilm(join(dir, 'index.html'), output, OPEN)

    const row = rowAt(await rowsOf(output, 550), 30)
    expect(row.findIndex((v) => v > 12)).toBeGreaterThanOrEqual(98)
    const { start, end } = rampOf(row)
    expect(end - start).toBeLessThanOrEqual(2)
  }, 300_000)

  it('leaves the shapes inside a zooming camera to the camera', async () => {
    // The camera zooms in fast; the bars inside it hold still within it and get no filter of their own.
    const dir = await filmDir(
      film(
        `<div id="camera" style="position:absolute;inset:0;transform-origin:960px 540px"><div style="position:absolute;top:500px;left:600px;width:100px;height:80px;background:#fff"></div><div style="position:absolute;top:450px;left:1200px;width:80px;height:100px;background:#fff"></div></div>`,
        `document.getElementById('camera').style.transform = 'scale(' + (1 + t * 1.2) + ')'`,
      ),
    )

    const stats = await renderAuthoredFilm(join(dir, 'index.html'), join(dir, 'film.mp4'), OPEN)

    expect(stats.filtered).toBeLessThanOrEqual(stats.frames)
  }, 300_000)

  /**
   * The ink of a text in every frame of the delivered file, read inside `region`: how much ink, its
   * vertical centre and how widely it spreads across. A camera that only scales and moves the text
   * keeps ink / spread² the same, since both grow with the square of the zoom; letters redrawn in
   * another shape at each size change it.
   */
  async function inkOf(
    output: string,
    region: { x: number; y: number; width: number; height: number },
  ) {
    const { x, y, width, height } = region
    const { stdout } = await run(
      'ffmpeg',
      [
        '-v',
        'error',
        '-i',
        output,
        '-vf',
        `crop=${width}:${height}:${x}:${y},format=gray`,
        '-f',
        'rawvideo',
        '-',
      ],
      { encoding: 'buffer', maxBuffer: 1 << 26 },
    )
    const size = width * height
    const frames = []
    for (let at = 0; at + size <= stdout.length; at += size) {
      let ink = 0
      let sumX = 0
      let sumY = 0
      for (let i = 0; i < size; i++) {
        const v = Math.max(0, stdout[at + i]! - 16)
        ink += v
        sumX += v * (i % width)
        sumY += v * Math.floor(i / width)
      }
      const centreX = sumX / ink
      let spread = 0
      for (let i = 0; i < size; i++)
        spread += Math.max(0, stdout[at + i]! - 16) * ((i % width) - centreX) ** 2
      frames.push({ ink, centreY: sumY / ink, shape: ink / (spread / ink) })
    }
    return frames
  }
  /** How far a series wanders from a parabola through it, in its own units: what a smooth move is not. */
  function wobble(values: number[]): number {
    const n = values.length
    const xs = values.map((_, i) => i)
    const s = [0, 1, 2, 3, 4].map((k) => xs.reduce((sum, x) => sum + x ** k, 0))
    const t = [0, 1, 2].map((k) => xs.reduce((sum, x, i) => sum + x ** k * values[i]!, 0))
    const m = [
      [s[0]!, s[1]!, s[2]!],
      [s[1]!, s[2]!, s[3]!],
      [s[2]!, s[3]!, s[4]!],
    ]
    const det = (a: number[][]) =>
      a[0]![0]! * (a[1]![1]! * a[2]![2]! - a[1]![2]! * a[2]![1]!) -
      a[0]![1]! * (a[1]![0]! * a[2]![2]! - a[1]![2]! * a[2]![0]!) +
      a[0]![2]! * (a[1]![0]! * a[2]![1]! - a[1]![1]! * a[2]![0]!)
    const d = det(m)
    const c = [0, 1, 2].map(
      (j) => det(m.map((row, r) => row.map((v, k) => (k === j ? t[r]! : v)))) / d,
    )
    const residual = values.map((v, x) => v - (c[0]! + c[1]! * x + c[2]! * x * x))
    return Math.sqrt(residual.reduce((sum, r) => sum + r * r, 0) / n)
  }
  // A camera drifting in slowly on a line of text, 1x to 1.074x in 1.5 s: the push-in a film holds
  // on a caption. Each frame moves the text less than a pixel, too little for motion blur to hide.
  const DRIFT = film(
    `<div id="camera" style="position:absolute;inset:0;transform-origin:0 0"><div style="position:absolute;left:520px;top:520px;color:#fff;font:600 40px sans-serif;white-space:nowrap">Then it files the issue. Against itself.</div></div>`,
    `document.getElementById('camera').style.transform = 'scale(' + (1 + t * 0.0493) + ')'`,
  )
  const DRIFT_REGION = { x: 480, y: 490, width: 1100, height: 120 }

  it('keeps the letters of a text in one shape while the camera drifts', async () => {
    const dir = await filmDir(DRIFT)
    const output = join(dir, 'film.mp4')
    await renderAuthoredFilm(join(dir, 'index.html'), output, { workers: 2 })

    const shapes = (await inkOf(output, DRIFT_REGION)).map((f) => f.shape)
    const drift =
      (Math.max(...shapes) - Math.min(...shapes)) / (shapes.reduce((a, b) => a + b) / shapes.length)
    expect(drift).toBeLessThan(0.025)
  }, 300_000)

  it('moves a drifting text more smoothly when it draws each frame at twice the size', async () => {
    const dir = await filmDir(DRIFT)
    const plain = join(dir, 'plain.mp4')
    const fine = join(dir, 'fine.mp4')
    await renderAuthoredFilm(join(dir, 'index.html'), plain, { workers: 2 })
    await renderAuthoredFilm(join(dir, 'index.html'), fine, { workers: 2, supersample: 2 })

    const [plainWobble, fineWobble] = await Promise.all(
      [plain, fine].map(async (file) =>
        wobble((await inkOf(file, DRIFT_REGION)).map((f) => f.centreY)),
      ),
    )
    expect(fineWobble).toBeLessThan(plainWobble * 0.7)
  }, 300_000)

  it('draws a film at twice the size from the command line and delivers it at its own size', async () => {
    const dir = await filmDir(page())
    const output = join(dir, 'film.mp4')
    const cli = join(import.meta.dirname, '..', 'src', 'cli.ts')

    await run('npx', ['tsx', cli, join(dir, 'index.html'), output, 'en-US', '2', '2'])

    const { stdout } = await run('ffprobe', [
      ...['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height'],
      ...['-of', 'csv=p=0', output],
    ])
    expect(stdout.trim()).toBe('1920,1080')
    await expect(
      run('npx', ['tsx', cli, join(dir, 'index.html'), output, 'en-US', '2', '3']),
    ).rejects.toThrow(/supersample: 1 or 2/)
  }, 300_000)

  it('renders every frame at 60 fps, split across workers, with motion blur', async () => {
    const dir = await filmDir(page())
    const output = join(dir, 'film.mp4')
    await renderAuthoredFilm(join(dir, 'index.html'), output, { workers: 2 })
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

  it('finds the instant a film cuts from one picture to another', async () => {
    const dir = await filmDir(
      page().replace(
        'window.seek = t => {',
        "window.seek = t => { document.body.style.background = t < 1 ? '#101010' : '#f0f0f0';",
      ),
    )
    const output = join(dir, 'film.mp4')
    await renderAuthoredFilm(join(dir, 'index.html'), output, { workers: 2 })

    const jumps = await sceneJumps(output)

    expect(jumps).toHaveLength(1)
    expect(jumps[0]).toBeCloseTo(1, 1)
  }, 300_000)

  it('finds no cut in a film that only moves', async () => {
    const dir = await filmDir(page())
    const output = join(dir, 'film.mp4')
    await renderAuthoredFilm(join(dir, 'index.html'), output, { workers: 2 })

    expect(await sceneJumps(output)).toEqual([])
  }, 300_000)

  it('finds a frame where a shape shows for that frame alone', async () => {
    const dir = await filmDir(
      page()
        .replace(
          '<script>',
          '<div id="flash" style="position:absolute;top:0;left:0;width:1920px;height:300px;background:#fff;opacity:0"></div>\n<script>',
        )
        .replace(
          'window.seek = t => {',
          "window.seek = t => { document.getElementById('flash').style.opacity = Math.round(t * 60) === 60 ? '1' : '0';",
        ),
    )
    const output = join(dir, 'film.mp4')
    await renderAuthoredFilm(join(dir, 'index.html'), output, { workers: 2 })

    expect(await framePops(output)).toEqual([60])
  }, 300_000)

  it('finds no pop in a film that only moves', async () => {
    const dir = await filmDir(page())
    const output = join(dir, 'film.mp4')
    await renderAuthoredFilm(join(dir, 'index.html'), output, { workers: 2 })

    expect(await framePops(output)).toEqual([])
  }, 300_000)

  it('counts every frame of a rendered film and finds no decode error', async () => {
    const dir = await filmDir(page())
    const output = join(dir, 'film.mp4')
    await renderAuthoredFilm(join(dir, 'index.html'), output, { workers: 2 })

    const measure = await measureAuthoredFilm(output)

    expect({ frames: measure.frames, decodeErrors: measure.decodeErrors }).toEqual({
      frames: 120,
      decodeErrors: '',
    })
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
    await renderAuthoredFilm(join(dir, 'index.html'), output, { workers: 2, motionBlur: false })
    const measure = await measureAuthoredFilm(output)
    expect(measure).toMatchObject({ stillShare: 0, longestStill: 0, blackRuns: 0 })
    expect(measure.seconds).toBeCloseTo(3, 1)
  }, 300_000)

  it('measures a film whose picture never changes as still throughout', async () => {
    const dir = await filmDir(page({ duration: 3 }).replace("+ 'px'; };", "* 0 + 'px'; };"))
    const output = join(dir, 'film.mp4')
    await renderAuthoredFilm(join(dir, 'index.html'), output, { workers: 2, motionBlur: false })
    const measure = await measureAuthoredFilm(output)
    expect(measure.stillShare).toBe(1)
    expect(measure.longestStill).toBeGreaterThanOrEqual(2.6)
  }, 300_000)

  it('finds no pop in a film that holds still between moves', async () => {
    const dir = await filmDir(
      page().replace(
        "window.seek = t => { document.getElementById('box').style.left = (t / 2) * 1720 + 'px'; };",
        "window.seek = t => { const u = t < 0.5 ? t : t < 1.5 ? 0.5 : t - 1; document.getElementById('box').style.left = u * 860 + 'px'; };",
      ),
    )
    const output = join(dir, 'film.mp4')
    await renderAuthoredFilm(join(dir, 'index.html'), output, { workers: 2 })

    expect(await framePops(output)).toEqual([])
  }, 300_000)

  it('counts a black stretch inside the film but not a fade at its ends', async () => {
    const dark = (from: number, to: number) => `(t >= ${from} && t < ${to})`
    const html = page({ duration: 4 }).replace(
      'window.seek = t => {',
      `window.seek = t => { document.body.style.visibility = (${dark(0, 0.4)} || ${dark(1.5, 2.1)}) ? 'hidden' : 'visible';`,
    )
    const dir = await filmDir(html.replace('background:#101010', 'background:#000'))
    const output = join(dir, 'film.mp4')
    await renderAuthoredFilm(join(dir, 'index.html'), output, { workers: 2, motionBlur: false })
    expect((await measureAuthoredFilm(output)).blackRuns).toBe(1)
  }, 300_000)
})

describe('a carousel document', () => {
  it('lays each slide on its own page of one PDF, in order', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'carousel-pdf-'))
    const slides = []
    for (const [i, color] of ['red', 'blue', 'green'].entries()) {
      const file = join(dir, `slide-${i}.png`)
      await run('ffmpeg', [
        '-v',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        `color=${color}:s=1080x1350`,
        '-frames:v',
        '1',
        file,
      ])
      slides.push(file)
    }
    const output = join(dir, 'carousel.pdf')

    await stillsToPdf(slides, { width: 1080, height: 1350 }, output)

    const pdf = await readFile(output, 'latin1')
    expect(pdf.startsWith('%PDF')).toBe(true)
    expect(pdf.match(/\/Type\s*\/Page[^s]/g)).toHaveLength(3)
  }, 120_000)
})
