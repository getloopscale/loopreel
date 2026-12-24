import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { renderAuthoredFilm } from '@loopreel/render'
import { measureLoudness } from 'loopzero-sdk-tools/media'
import { describe, expect, it } from 'vitest'

import type { VideoState } from '../../production/state'
import {
  authorFilmStage,
  finishAuthoredFilmStage,
  finishCarouselStage,
  type AuthoredServices,
  type RenderPictures,
} from './stages'
import { carouselPiece, FILM_PAGE, prepareFilmFolder } from './film-author'

const run = promisify(execFile)

/** A 4 s film: the product window crosses the frame the whole time, with one line over it. */
const PAGE = `<!DOCTYPE html><html><body style="margin:0;width:1920px;height:1080px;overflow:hidden;background:#f4efe6">
<div data-product id="win" style="position:absolute;top:200px;width:1200px;height:700px;background:#fff;border:2px solid #222"></div>
<div class="h" id="line" style="position:absolute;top:60px;left:120px;font:96px sans-serif;color:#111"></div>
<script>
const lang = new URLSearchParams(location.search).get('lang') || 'en-US';
document.getElementById('line').textContent = lang === 'pt-BR' ? 'Uma linha' : 'One line';
window.FILM = { duration: 4, fps: 60, bpm: 120, cues: [0.4, 1, 1.6, 2.2, 2.8, 3.2].map((t) => ({ t, sound: 'click' })) };
window.seek = t => { document.getElementById('win').style.left = (100 + t * 120) + 'px'; };
window.seek(0); window.READY = true;
</script></body></html>`

const film = {
  title: 'Acme Queue',
  beats: [
    { start: 0, end: 1.5, text: 'the pain' },
    { start: 1.5, end: 3, text: 'the turn' },
    { start: 3, end: 4, text: 'the end' },
  ],
  music: 'Warm piano over a light pulse, building at the turn, resolved at the end. No vocals.',
  open: [],
}

async function services(
  page = PAGE,
): Promise<
  AuthoredServices & { videoDir: string; briefs: string[]; prompts: string[]; scoreBriefs: number }
> {
  const videoDir = await mkdtemp(join(tmpdir(), 'authored-stages-'))
  const briefs: string[] = []
  const prompts: string[] = []
  const studio: AuthoredServices & {
    videoDir: string
    briefs: string[]
    prompts: string[]
    scoreBriefs: number
  } = {
    videoDir,
    briefs,
    prompts,
    scoreBriefs: 0,
    limits: { minSeconds: 2, maxSeconds: 10 },
    workers: 2,
    write: async ({ dir, brief }) => {
      briefs.push(brief)
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, FILM_PAGE), page)
      return film
    },
    // The sound designer: a bright brief naming the film's last beat.
    scoreBrief: async ({ beats }) => {
      studio.scoreBriefs += 1
      return `Bright electronic pop, 112 BPM, instrumental, no vocals, ending on ${beats.at(-1)?.text}.`
    },
    // A chord that grows louder over the length asked for and pulses at 120 BPM, as MP3.
    compose: async (prompt, seconds) => {
      prompts.push(prompt)
      const file = join(videoDir, `score-${randomUUID()}.mp3`)
      await run('ffmpeg', [
        '-v',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        `sine=frequency=330:duration=${seconds}:sample_rate=48000`,
        '-af',
        // Each pulse rises over 10 ms, as a drum does: a rise of one sample is a click the AAC
        // encoder turns into a peak no music has.
        `volume='(0.05+0.6*t/${seconds})*(0.4+0.6*min(1,mod(t,0.5)/0.01)*exp(-25*mod(t,0.5)))':eval=frame`,
        '-c:a',
        'libmp3lame',
        file,
      ])
      return new Uint8Array(await readFile(file))
    },
  }
  return studio
}

const state = (): VideoState => ({
  request: {
    videoId: randomUUID(),
    kind: 'launch',
    productName: 'Acme Queue',
    brief: 'Launch the approval queue.',
    autopilot: true,
    method: 'author',
  },
  decisions: [],
})

describe('the film author method in the studio', () => {
  it("scores the film from the sound designer's brief, written once for the same beats", async () => {
    const studio = await services()
    const video = state()
    const authored = await authorFilmStage(studio, video)

    await finishAuthoredFilmStage(studio, { ...video, authored })
    await finishAuthoredFilmStage(studio, { ...video, authored })

    expect(studio.prompts).toEqual([
      'Bright electronic pop, 112 BPM, instrumental, no vocals, ending on the end.',
    ])
    expect(studio.scoreBriefs).toBe(1)
  }, 600_000)

  it('writes the film and takes a still of each beat in each language', async () => {
    const studio = await services()
    const video = state()

    const authored = await authorFilmStage(studio, video)

    expect(studio.briefs[0]).toContain('Launch the approval queue.')
    expect(authored.stills).toHaveLength(6)
    expect(authored.stills.map((s) => s.at)).toEqual([0.75, 2.25, 3.5, 0.75, 2.25, 3.5])
    for (const still of authored.stills)
      await access(join(studio.videoDir, video.request.videoId, still.file))
  }, 120_000)

  it('delivers each language scored at the floor loudness, with a frame of each beat and no problems', async () => {
    const studio = await services()
    const video = state()
    const authored = await authorFilmStage(studio, video)

    const { render, review } = await finishAuthoredFilmStage(studio, { ...video, authored })

    expect(review.problems).toEqual([])
    expect(render.films.map((f) => f.language)).toEqual(['pt-BR', 'en-US'])
    for (const delivered of render.films) {
      const loudness = await measureLoudness(
        join(studio.videoDir, video.request.videoId, delivered.file),
      )
      expect(Math.abs(loudness.integratedLufs + 16)).toBeLessThanOrEqual(0.5)
      expect(delivered.seconds).toBeCloseTo(4, 1)
    }
    expect(review.films[1]?.frames.map((f) => f.file)).toEqual([
      'review-en-US-1.jpg',
      'review-en-US-2.jpg',
      'review-en-US-3.jpg',
    ])
  }, 600_000)

  it('shows the director four frames of each beat, across the join into it', async () => {
    const studio = await services()
    const video = state()
    const authored = await authorFilmStage(studio, video)

    const { review } = await finishAuthoredFilmStage(studio, { ...video, authored })

    const second = review.films[1]?.frames[1]
    expect(second?.times).toEqual([1.3, 1.7, 2.25, 2.75])
    const { stdout } = await run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'stream=width,height',
      '-of',
      'csv=p=0',
      join(studio.videoDir, video.request.videoId, second?.file ?? ''),
    ])
    expect(stdout.trim()).toBe('1920,1080')
  }, 600_000)

  it('renders both pictures through the renderer it is given, once, instead of here', async () => {
    const calls: { page: string; languages: string[] }[] = []
    const studio = await services()
    const video = state()
    const authored = await authorFilmStage(studio, video)
    // Another machine's render, stood in for by a local one of the same page.
    const renderPictures: RenderPictures = async (page, pictures) => {
      calls.push({ page, languages: pictures.map((p) => p.language) })
      for (const { language, output } of pictures)
        await renderAuthoredFilm(page, output, { language, workers: 2 })
    }

    const { render, review } = await finishAuthoredFilmStage(
      { ...studio, renderPictures },
      { ...video, authored },
    )

    expect(calls).toEqual([
      {
        page: join(studio.videoDir, video.request.videoId, authored.dir, FILM_PAGE),
        languages: ['pt-BR', 'en-US'],
      },
    ])
    expect(review.problems).toEqual([])
    expect(render.films.map((f) => f.seconds)).toEqual([expect.closeTo(4, 1), expect.closeTo(4, 1)])
  }, 600_000)

  it('names a hard cut that no sound cue marks', async () => {
    const cut = PAGE.replace(
      'window.seek = t => {',
      "window.seek = t => { document.body.style.background = t < 2 ? '#f4efe6' : '#1d2b3a';",
    )
    const studio = await services(cut)
    const video = state()
    const authored = await authorFilmStage(studio, video)

    const { review } = await finishAuthoredFilmStage(studio, { ...video, authored })

    expect(review.problems.join('\n')).toMatch(
      /en-US: the whole picture jumps at 2\.0\d s with no sound cue there/,
    )
  }, 600_000)

  it('names a frame that shows something for itself alone', async () => {
    const pop = PAGE.replace(
      '<script>',
      '<div id="flash" style="position:absolute;top:0;left:0;width:1920px;height:160px;background:#111;opacity:0"></div>\n<script>',
    ).replace(
      'window.seek = t => {',
      "window.seek = t => { document.getElementById('flash').style.opacity = Math.round(t * 60) === 120 ? '1' : '0';",
    )
    const studio = await services(pop)
    const video = state()
    const authored = await authorFilmStage(studio, video)

    const { review } = await finishAuthoredFilmStage(studio, { ...video, authored })

    expect(review.problems.join('\n')).toMatch(
      /en-US: one frame at 2\.00 s differs from both frames around it/,
    )
  }, 600_000)

  it('names a stretch where nothing moves', async () => {
    const held = PAGE.replace(
      "(100 + t * 120) + 'px'",
      "(100 + (t < 1.5 ? t : t < 2.2 ? 1.5 : t - 0.7) * 120) + 'px'",
    )
    const studio = await services(held)
    const video = state()
    const authored = await authorFilmStage(studio, video)

    const { review } = await finishAuthoredFilmStage(studio, { ...video, authored })

    expect(review.problems.join('\n')).toMatch(/en-US: nothing moves from 1\.5\d s to 2\.2\d s/)
  }, 600_000)

  it('plays a sound at each cue the page declares, over the score', async () => {
    const studio = await services()
    const click = join(studio.videoDir, 'click.wav')
    await run('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'anoisesrc=d=0.08:a=0.6:r=48000:seed=7',
      click,
    ])
    const asked: string[][] = []
    const withSounds: AuthoredServices = {
      ...studio,
      sounds: async (kinds) => {
        asked.push(kinds)
        return { click }
      },
    }
    const video = state()
    const authored = await authorFilmStage(withSounds, video)
    const { render, review } = await finishAuthoredFilmStage(withSounds, { ...video, authored })
    expect(review.problems).toEqual([])
    expect(asked).toEqual([['click']])
    // Each language also comes with its effects and no score, for an editor's own music.
    for (const film of render.films) {
      expect(film.withoutMusic).toBe(`authored/film-${film.language}-without-music.mp4`)
      await access(join(studio.videoDir, video.request.videoId, film.withoutMusic ?? ''))
    }
    const delivered = join(studio.videoDir, video.request.videoId, render.films[0]?.file ?? '')
    const peakAround = async (start: number) => {
      const { stderr } = await run('ffmpeg', [
        '-v',
        'info',
        '-ss',
        String(start),
        '-t',
        '0.15',
        '-i',
        delivered,
        '-af',
        'astats=measure_overall=Peak_level:measure_perchannel=none',
        '-f',
        'null',
        '-',
      ])
      return Number(/Peak level dB: (-?[\d.]+)/.exec(stderr)?.[1])
    }
    // The click is loudest on its cue at 1.6 s: the window straddles it.
    expect((await peakAround(1.55)) - (await peakAround(1.85))).toBeGreaterThan(3)
  }, 600_000)

  it("lays the score on the page's tempo, with a beat on every half second at 120 BPM", async () => {
    const studio = await services()
    const tempos: (number | undefined)[] = []
    // A composer that misses the tempo, as ACE-Step does: clicks at 114.4 BPM from 0.21 s.
    const offTempo: AuthoredServices = {
      ...studio,
      compose: async (_prompt, seconds, _signal, bpm) => {
        tempos.push(bpm)
        const file = join(studio.videoDir, `score-${randomUUID()}.mp3`)
        // prettier-ignore
        await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='0.6*sin(2*PI*900*t)*exp(-60*mod(t-0.21,${60 / 114.4}))*gte(t,0.21)':s=48000:d=${seconds}`, '-c:a', 'libmp3lame', file])
        return new Uint8Array(await readFile(file))
      },
    }
    const video = state()
    const authored = await authorFilmStage(offTempo, video)

    const { render } = await finishAuthoredFilmStage(offTempo, { ...video, authored })

    expect(tempos).toEqual([120])
    const delivered = join(studio.videoDir, video.request.videoId, render.films[0]?.file ?? '')
    const { stdout } = await run(
      'ffmpeg',
      ['-v', 'error', '-i', delivered, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'],
      { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 },
    )
    const x = new Float32Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.byteLength / 4))
    // The loudest sample around each half second after the fade in sits on it.
    for (const beat of [1, 1.5, 2, 2.5, 3]) {
      let loudest = Math.round((beat - 0.2) * 48_000)
      for (let i = loudest; i < Math.round((beat + 0.2) * 48_000); i++)
        if (Math.abs(x[i] ?? 0) > Math.abs(x[loudest] ?? 0)) loudest = i
      expect(Math.abs(loudest / 48_000 - beat), `beat at ${beat} s`).toBeLessThanOrEqual(1 / 60)
    }
  }, 600_000)
})

describe('a carousel in the studio', () => {
  /** The author of a carousel: the starting page as it is, five slides of 4:5. */
  async function carouselStudio(): Promise<
    AuthoredServices & { videoDir: string; pieces: unknown[] }
  > {
    const videoDir = await mkdtemp(join(tmpdir(), 'carousel-stages-'))
    const pieces: unknown[] = []
    return {
      videoDir,
      pieces,
      write: async ({ dir, piece }) => {
        pieces.push(piece)
        await prepareFilmFolder(dir, carouselPiece('portrait'))
        return {
          title: 'Acme Queue',
          beats: [0, 1, 2, 3, 4].map((i) => ({ start: i, end: i + 1, text: `slide ${i + 1}` })),
          open: [],
        }
      },
      compose: () => Promise.reject(new Error('a carousel has no score')),
    }
  }

  const carousel = (): VideoState => ({
    ...state(),
    request: { ...state().request, kind: 'carousel', format: 'portrait' },
  })

  it('has the author write a 4:5 carousel and takes a still of each slide', async () => {
    const studio = await carouselStudio()
    const video = carousel()

    const authored = await authorFilmStage(studio, video)

    expect(studio.pieces[0]).toEqual(carouselPiece('portrait'))
    expect(authored.stills.map((s) => s.at)).toEqual([
      0.5, 1.5, 2.5, 3.5, 4.5, 0.5, 1.5, 2.5, 3.5, 4.5,
    ])
  }, 300_000)

  it('delivers each language as one PNG per slide and one PDF, with no problems and no score', async () => {
    const studio = await carouselStudio()
    const video = carousel()
    const authored = await authorFilmStage(studio, video)

    const { render, review } = await finishCarouselStage(studio, { ...video, authored })

    expect(review.problems).toEqual([])
    for (const delivered of render.films) {
      const dir = join(studio.videoDir, video.request.videoId)
      expect((await readFile(join(dir, delivered.file), 'latin1')).startsWith('%PDF')).toBe(true)
      expect(delivered.slides).toHaveLength(5)
      const png = await readFile(join(dir, delivered.slides?.[0] ?? ''))
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1350])
    }
    expect(review.films[1]?.frames.map((f) => f.file)).toHaveLength(5)
  }, 300_000)
})
