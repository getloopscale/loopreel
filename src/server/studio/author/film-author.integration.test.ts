import { execFile } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { authoredStills, openAuthoredFilm } from '@loopreel/render'
import { describe, expect, it } from 'vitest'

import {
  carouselPiece,
  checkFilm,
  contactSheetOfFilm,
  FILM_PAGE,
  filmAuthorTools,
  prepareFilmFolder,
} from './film-author'

const run = promisify(execFile)
const LIMITS = { minSeconds: 35, maxSeconds: 45 }

async function startedFolder(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'film-author-'))
  await prepareFilmFolder(dir)
  return dir
}

describe('the film author folder', () => {
  it('starts from a page the renderer accepts in both languages, still to be animated', async () => {
    const dir = await startedFolder()
    const check = await checkFilm(dir, LIMITS)
    // The starting page holds its one window still after it lands: the author animates the film.
    expect(check.problems.length).toBeGreaterThan(0)
    for (const problem of check.problems) expect(problem).toMatch(/^en-US: nothing moves from /)
    expect(check.duration).toBe(40)
  }, 300_000)

  it('keeps a page the author already wrote', async () => {
    const dir = await startedFolder()
    await writeFile(join(dir, FILM_PAGE), '<!DOCTYPE html><p>mine</p>')
    await prepareFilmFolder(dir)
    expect(await readFile(join(dir, FILM_PAGE), 'utf8')).toContain('mine')
  })

  it('shows the author the instants it asks for as one sheet of four columns', async () => {
    const dir = await startedFolder()
    const sheet = await contactSheetOfFilm(dir, [1, 2, 5, 10, 20], 'pt-BR')
    const file = join(dir, 'sheet.jpg')
    await writeFile(file, sheet)
    const { stdout } = await run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'stream=width,height',
      '-of',
      'csv=p=0',
      file,
    ])
    expect(stdout.trim()).toBe('2560,720')
  }, 120_000)

  it('names a film whose length is outside the limits', async () => {
    const dir = await startedFolder()
    const check = await checkFilm(dir, { minSeconds: 10, maxSeconds: 20 })
    expect(check.problems.join('\n')).toMatch(/lasts 40 s; it must last 10 to 20 s/)
  }, 120_000)

  it('names a page that carries state from one instant to the next', async () => {
    const dir = await startedFolder()
    const page = join(dir, FILM_PAGE)
    const html = await readFile(page, 'utf8')
    await writeFile(
      page,
      html.replace(
        'function seek(t) {',
        "let seen = 0;\nfunction seek(t) {\n  seen += 1; $('ground').style.opacity = String(1 - (seen % 7) / 10);",
      ),
    )
    const check = await checkFilm(dir, LIMITS)
    expect(check.problems.join('\n')).toMatch(/seek\(t\) must draw from t alone/)
  }, 120_000)

  it('names a page whose picture depends on the instants drawn before it', async () => {
    const dir = await startedFolder()
    const page = join(dir, FILM_PAGE)
    const html = await readFile(page, 'utf8')
    await writeFile(
      page,
      html.replace(
        'function seek(t) {',
        "let passed = false;\nfunction seek(t) {\n  if (t >= 12 && t < 14) passed = true;\n  $('ground').style.opacity = passed && t >= 20 ? '0.5' : '1';",
      ),
    )

    const check = await checkFilm(dir, LIMITS)

    expect(check.problems.join('\n')).toMatch(/seek\(t\) must draw from t alone/)
  }, 300_000)

  it('shows the author its frames as a picture', async () => {
    const dir = await startedFolder()
    const look = filmAuthorTools(dir, LIMITS).find((tool) => tool.name === 'look_at_film')
    const shown = await look?.handler({ times: [2, 8], language: 'en-US' })
    expect(Array.isArray(shown) && shown[0]).toMatchObject({
      type: 'image',
      source: { media_type: 'image/jpeg' },
    })
  }, 120_000)
})

describe('a file tool of the film author', () => {
  it('answers each change with the new size and hash of the file', async () => {
    const dir = await startedFolder()
    const edit = filmAuthorTools(dir, LIMITS).find((tool) => tool.name === 'edit_file')
    const first = await edit?.handler({
      path: FILM_PAGE,
      old_string: 'DUR = 40',
      new_string: 'DUR = 41',
    })
    const second = await edit?.handler({
      path: FILM_PAGE,
      old_string: 'DUR = 41',
      new_string: 'DUR = 42',
    })
    expect(String(first)).toMatch(/index\.html is now \d+ bytes, sha256 [0-9a-f]{12}\./)
    expect(second).not.toBe(first)
  })
})

describe('the reading checks of a film', () => {
  it('names two lines that show over each other', async () => {
    const dir = await startedFolder()
    const page = join(dir, FILM_PAGE)
    const html = await readFile(page, 'utf8')
    await writeFile(
      page,
      html
        .replace(
          '<div id="black"',
          '<div id="l2" class="h" style="left:140px;top:420px;font-size:112px;color:#fff">Second line</div>\n  <div id="black"',
        )
        .replace(
          'L.l1(t, -1.5, 4.2)',
          "L.l1(t, -1.5, 4.2)\n  op($('l2'), seg(t, 3.0, 3.4) * (1 - seg(t, 5, 5.4)));",
        ),
    )
    const check = await checkFilm(dir, LIMITS)
    expect(check.problems.join('\n')).toMatch(/lines show over each other .*3\.\d s/)
  }, 300_000)

  it('names a story line too short on screen to read', async () => {
    const dir = await startedFolder()
    const page = join(dir, FILM_PAGE)
    const html = await readFile(page, 'utf8')
    await writeFile(
      page,
      html
        .replace(
          '<div id="black"',
          '<div id="l2" class="h" style="left:140px;top:420px;font-size:112px;color:#fff">Every dish gets its own drawing</div>\n  <div id="black"',
        )
        .replace(
          'L.l1(t, -1.5, 4.2)',
          "L.l1(t, -1.5, 4.2)\n  op($('l2'), t >= 10 && t < 11 ? 1 : 0);",
        ),
    )

    const check = await checkFilm(dir, LIMITS)

    expect(check.problems.join('\n')).toMatch(
      /the line "Every dish gets its own drawing" is on screen 1\.0 s from 10\.0 s/,
    )
  }, 300_000)

  it('names a story line that does not stand out from the ground behind it', async () => {
    const dir = await startedFolder()
    const page = join(dir, FILM_PAGE)
    const html = await readFile(page, 'utf8')
    await writeFile(
      page,
      html
        .replace(
          '<div id="black"',
          '<div id="l2" class="h" style="left:140px;top:620px;font-size:112px;color:#2a2c30">Hard to see</div>\n  <div id="black"',
        )
        .replace(
          'L.l1(t, -1.5, 4.2)',
          "L.l1(t, -1.5, 4.2)\n  op($('l2'), t >= 1 && t < 3 ? 1 : 0);",
        ),
    )

    const check = await checkFilm(dir, LIMITS)

    expect(check.problems.join('\n')).toMatch(/the line "Hard to see" stands out 1\.\d:1/)
  }, 300_000)

  it('names a story line set too small to read on a phone', async () => {
    const dir = await startedFolder()
    const page = join(dir, FILM_PAGE)
    const html = await readFile(page, 'utf8')
    await writeFile(
      page,
      html
        .replace(
          '<div id="black"',
          '<div id="l2" class="h" style="left:140px;top:620px;font-size:20px;color:#fff">Fine print</div>\n  <div id="black"',
        )
        .replace(
          'L.l1(t, -1.5, 4.2)',
          "L.l1(t, -1.5, 4.2)\n  op($('l2'), t >= 1 && t < 3 ? 1 : 0);",
        ),
    )

    const check = await checkFilm(dir, LIMITS)

    expect(check.problems.join('\n')).toMatch(
      /the line "Fine print" is 2\d px tall .* under the 28 px/,
    )
  }, 300_000)

  it('names a stretch where the text on screen is too small to read', async () => {
    const dir = await startedFolder()
    const page = join(dir, FILM_PAGE)
    const rows = Array.from(
      { length: 12 },
      (_, i) => `<span>Row ${i} with service and status</span><br>`,
    ).join('')
    const html = await readFile(page, 'utf8')
    await writeFile(
      page,
      html
        .replace(
          '<div id="black"',
          `<div id="tiny" style="left:200px;top:200px;font-size:11px;line-height:1.2;color:#222;background:#fff;white-space:normal">${rows}</div>\n  <div id="black"`,
        )
        .replace(
          'L.l1(t, -1.5, 4.2)',
          "L.l1(t, -1.5, 4.2)\n  op($('tiny'), seg(t, 10, 10.1) * (1 - seg(t, 13, 13.1)));",
        ),
    )
    const check = await checkFilm(dir, LIMITS)
    expect(check.problems.join('\n')).toMatch(/too small to read from 10\.\d s to 1[23]\.\d s/)
  }, 300_000)
})

describe('the product check of a film', () => {
  it('names a film whose product is on screen less than 70 % of the time', async () => {
    const dir = await startedFolder()
    const page = join(dir, FILM_PAGE)
    const html = await readFile(page, 'utf8')
    await writeFile(
      page,
      html.replace(
        "op($('win'), seg(t, 4.5, 5.3)) // the product enters after the opening line, on a beat",
        "op($('win'), seg(t, 4.5, 5.3) * (1 - seg(t, 15, 15.4))) // the product leaves at 15 s",
      ),
    )
    const check = await checkFilm(dir, LIMITS)
    expect(check.problems.join('\n')).toMatch(/product is on screen in only [0-9]+ % of the film/)
  }, 300_000)

  it('names a film where nothing is marked as product', async () => {
    const dir = await startedFolder()
    const page = join(dir, FILM_PAGE)
    const html = await readFile(page, 'utf8')
    await writeFile(page, html.replaceAll('data-product', 'data-other'))
    const check = await checkFilm(dir, LIMITS)
    expect(check.problems.join('\n')).toMatch(/no element is marked data-product/)
  }, 300_000)

  it('names a sound cue the effects track cannot play', async () => {
    const dir = await startedFolder()
    const page = join(dir, FILM_PAGE)
    const html = await readFile(page, 'utf8')
    await writeFile(
      page,
      html.replace(
        'Film.start(seek, DUR, CUES, { bpm: BPM })',
        "Film.start(seek, DUR, [{ t: 2, sound: 'explosion' }], { bpm: BPM })",
      ),
    )
    const check = await checkFilm(dir, LIMITS)
    expect(check.problems.join('\n')).toMatch(/cue 1 is not \{ t, sound \}/)
  }, 300_000)

  it('names a film that declares no tempo for its score', async () => {
    const dir = await startedFolder()
    const page = join(dir, FILM_PAGE)
    const html = await readFile(page, 'utf8')
    await writeFile(
      page,
      html.replace('Film.start(seek, DUR, CUES, { bpm: BPM })', 'Film.start(seek, DUR, CUES)'),
    )

    const check = await checkFilm(dir, LIMITS)

    expect(check.problems.join('\n')).toMatch(/declare window\.FILM\.bpm/)
  }, 300_000)

  it('names a stretch of the page where nothing moves, before it is rendered', async () => {
    const dir = await startedFolder()
    const page = join(dir, FILM_PAGE)
    const html = await readFile(page, 'utf8')
    // The window slides 30 px a second the whole film, and the page draws 10 s for every instant
    // from 10 s to 12 s: two seconds where nothing moves.
    await writeFile(
      page,
      html
        .replace('function seek(t) {', 'function seek(t) {\n          if (t > 10 && t < 12) t = 10')
        .replace(
          'L.l1(t, -1.5, 4.2)',
          "L.l1(t, -1.5, 4.2)\n          tf($('win'), `translateX(${30 * t}px)`)",
        ),
    )

    const check = await checkFilm(dir, LIMITS)

    expect(check.problems.join('\n')).toMatch(/en-US: nothing moves from 10\.\d+ s to 1[12]\.\d+ s/)
  }, 300_000)

  it('names a film whose first frame is blank, since players show it before play', async () => {
    const dir = await startedFolder()
    const page = join(dir, FILM_PAGE)
    const html = await readFile(page, 'utf8')
    await writeFile(
      page,
      html.replace(
        // The fade from black every film opened with before.
        "op($('black'), ioc(seg(t, DUR - 0.6, DUR - 0.05)))",
        "op($('black'), Math.max(1 - seg(t, 0, 0.45), ioc(seg(t, DUR - 0.6, DUR - 0.05))))",
      ),
    )

    const check = await checkFilm(dir, LIMITS)

    expect(check.problems.join('\n')).toMatch(/first frame is blank/)
  }, 300_000)

  it('names a film with too few sound cues for what happens on screen', async () => {
    const dir = await startedFolder()
    const page = join(dir, FILM_PAGE)
    const html = await readFile(page, 'utf8')
    await writeFile(
      page,
      html.replace(
        'Film.start(seek, DUR, CUES, { bpm: BPM })',
        'Film.start(seek, DUR, [], { bpm: BPM })',
      ),
    )
    const check = await checkFilm(dir, LIMITS)
    expect(check.problems.join('\n')).toMatch(/declares 0 sound cues; at least [0-9]+/)
  }, 300_000)
})

describe('the carousel author folder', () => {
  const CAROUSEL = { minSeconds: 5, maxSeconds: 10 }

  async function carouselFolder(format: 'portrait' | 'square'): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'carousel-author-'))
    await prepareFilmFolder(dir, carouselPiece(format))
    return dir
  }

  it('starts from a 4:5 page that passes the check without sound cues', async () => {
    const dir = await carouselFolder('portrait')

    const check = await checkFilm(dir, CAROUSEL, carouselPiece('portrait'))

    expect(check.problems).toEqual([])
    expect(check.duration).toBe(5)
  }, 300_000)

  it('names a square carousel whose page is still 4:5', async () => {
    const dir = await carouselFolder('square')

    const check = await checkFilm(dir, CAROUSEL, carouselPiece('square'))

    expect(check.problems.join('\n')).toMatch(/the page is 1080x1350; it must be 1080x1080/)
  }, 300_000)

  it('draws each slide as a still at the slide size', async () => {
    const dir = await carouselFolder('portrait')

    const stills = await authoredStills(join(dir, FILM_PAGE), [0.5, 4.5], join(dir, 'stills'))

    for (const file of stills) {
      const png = await readFile(file)
      expect({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) }).toEqual({
        width: 1080,
        height: 1350,
      })
    }
  }, 300_000)
})

describe('a texture behind the words', () => {
  const CAROUSEL = { minSeconds: 5, maxSeconds: 10 }

  /** The starting carousel with a texture over its ground, under every slide. */
  async function texturedCarousel(
    countStyle = '',
    texture = "Film.texture($('tex'), 'dots')",
    inSeek = '',
  ): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'texture-'))
    await prepareFilmFolder(dir, carouselPiece('portrait'))
    const page = join(dir, FILM_PAGE)
    const html = await readFile(page, 'utf8')
    await writeFile(
      page,
      html
        .replace(
          '<section class="slide" id="s0">',
          '<div id="tex" style="position:absolute;inset:0"></div>\n<section class="slide" id="s0">',
        )
        .replaceAll('<div class="count">', `<div class="count" style="${countStyle}">`)
        .replace(
          'Film.start(seek, SLIDES, [], SIZE)',
          `${texture}\nFilm.start(seek, SLIDES, [], SIZE)`,
        )
        .replace(
          "$(`s${i}`).style.display = i === shown ? 'block' : 'none'",
          `$(\`s\${i}\`).style.display = i === shown ? 'block' : 'none'\n${inSeek}`,
        ),
    )
    return dir
  }

  it('names small text that sits right on the texture', async () => {
    const dir = await texturedCarousel()

    const check = await checkFilm(dir, CAROUSEL, carouselPiece('portrait'))

    expect(check.problems.join('\n')).toMatch(/text sits right on a texture from 1\.0 s .*"2\/5"/)
  }, 300_000)

  it('accepts small text on a solid panel over the texture', async () => {
    const dir = await texturedCarousel('background:#f4f1ea;padding:4px 10px')

    const check = await checkFilm(dir, CAROUSEL, carouselPiece('portrait'))

    expect(check.problems).toEqual([])
  }, 300_000)

  const MARK = `Film.texture($('tex'), 'mark', { mark: '<rect x="-80" y="-80" width="300" height="300"/>', color: '#ff0000' })`
  // Clear space around every word on the slide shown.
  const CLEAR =
    "Film.clearAround($('tex'), [...document.querySelectorAll('.slide')].filter((s) => s.style.display === 'block').flatMap((s) => [...s.querySelectorAll('.h, .count')]))"

  it('names a headline that sits on the brand mark pattern, whatever its size', async () => {
    const dir = await texturedCarousel('background:#f4f1ea', MARK)

    const check = await checkFilm(dir, CAROUSEL, carouselPiece('portrait'))

    expect(check.problems.join('\n')).toMatch(
      /text sits right on a texture from 0\.0 s .*"The promise,/,
    )
  }, 300_000)

  it('accepts words in the clear space cut around them on the brand mark pattern', async () => {
    const dir = await texturedCarousel('', MARK, CLEAR)

    const check = await checkFilm(dir, CAROUSEL, carouselPiece('portrait'))

    expect(check.problems).toEqual([])
  }, 300_000)

  it('masks the pattern away inside the clear space and keeps it outside', async () => {
    const dir = await texturedCarousel('', MARK, CLEAR)
    const [still] = await authoredStills(join(dir, FILM_PAGE), [0.5], join(dir, 'stills'))
    // The mean colour of a patch beside the cover's headline (inside its clear space) and of one
    // in the empty margin lower down (outside it).
    const green = async (x: number, y: number) => {
      const patch = join(dir, `patch-${x}-${y}.rgb`)
      await run('ffmpeg', [
        '-v',
        'error',
        '-y',
        '-i',
        still ?? '',
        '-vf',
        `crop=20:20:${x}:${y},scale=1:1`,
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        patch,
      ])
      return (await readFile(patch))[1] ?? 0
    }

    const inside = await green(50, 110)
    const outside = await green(30, 1250)

    expect(inside).toBeGreaterThanOrEqual(238)
    expect(outside).toBeLessThan(232)
  }, 300_000)

  it('keeps a brand mark pattern quiet and large, whatever the page asks', async () => {
    const dir = await texturedCarousel()
    const film = await openAuthoredFilm(join(dir, FILM_PAGE))
    try {
      const drawn = await film.evaluate(
        `Film.texture(document.getElementById('tex'), 'mark', { mark: '<circle cx="50" cy="50" r="40"/>', opacity: 0.5, size: 20 })`,
      )

      expect(drawn).toEqual({ opacity: 0.06, size: 160 })
    } finally {
      await film.close()
    }
  }, 120_000)
})
