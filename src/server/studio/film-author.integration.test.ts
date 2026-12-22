import { execFile } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { describe, expect, it } from 'vitest'

import {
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
  it('starts from a page the renderer accepts in both languages', async () => {
    const dir = await startedFolder()
    const check = await checkFilm(dir, LIMITS)
    expect(check.problems).toEqual([])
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
