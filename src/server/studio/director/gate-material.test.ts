import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { gateImages, gatePictures, MAX_GATE_IMAGES, reviewPictures } from './gate-material'
import { VIDEO_LANGUAGES } from '../../../shared/video'
import { sampleAnimatic, sampleAuthored } from '../../production/sample-stages'
import type { VideoState } from '../../production/workflow'

const videoId = '0b6c1f5e-8a1d-4c3e-9f3a-2d7b9e1c4a55'

async function videoWith(files: string[]) {
  const root = await mkdtemp(join(tmpdir(), 'loopreel-gate-'))
  for (const file of files) {
    await mkdir(join(root, videoId, file, '..'), { recursive: true })
    await writeFile(join(root, videoId, file), 'jpeg')
  }
  return root
}

describe('gatePictures', () => {
  it('sends every settled view before spending slots on reveals and ignores old files', async () => {
    const animatic = sampleAnimatic()
    for (const film of animatic.films) {
      film.sheet.stills = Array.from({ length: 24 }, (_, i) => ({
        chapter: Math.floor(i / 2),
        title: 'Queue',
        at: i,
        product: true,
        file: `still-${i + 1}.jpg`,
      }))
    }
    const state: VideoState = {
      request: {
        videoId,
        productName: 'Queue',
        kind: 'demo',
        brief: 'Review a case',
        autopilot: true,
      },
      animatic,
      decisions: [],
    }
    const root = await videoWith(['film-pt-BR/still-25.jpg'])
    const selection = reviewPictures(state, 'approve-storyboard')
    const pictures = await gatePictures(videoId, 'approve-storyboard', root, selection)
    expect(pictures).toHaveLength(24)
    expect(pictures.every((p) => /still-\d*[02468]\.jpg$/.test(p))).toBe(true)
    expect(pictures.at(-1)).toContain('film-en-US/still-24.jpg')
  })

  it('keeps both endings and divides the image budget across languages', async () => {
    const root = await videoWith(
      ['pt-BR', 'en-US'].flatMap((language) =>
        Array.from({ length: 13 }, (_, i) => `film-${language}/still-${i + 1}.jpg`),
      ),
    )
    const pictures = await gatePictures(videoId, 'approve-storyboard', root)
    for (const language of ['pt-BR', 'en-US']) {
      const selected = pictures.filter((p) => p.includes(language))
      expect(selected).toHaveLength(12)
      expect(selected.at(-1)).toMatch(/still-13\.jpg$/)
    }
  })

  it("judges the storyboard on each language's contact sheet, in chapter order", async () => {
    const root = await videoWith([
      'film-en-US/still-10.jpg',
      'film-en-US/still-9.jpg',
      'film-pt-BR/still-1.jpg',
      'film-en-US/index.html',
      'review-en-US-1.jpg',
    ])
    const pictures = await gatePictures(videoId, 'approve-storyboard', root)
    expect(pictures.map((p) => p.slice(root.length + videoId.length + 2))).toEqual([
      'film-pt-BR/still-1.jpg',
      'film-en-US/still-9.jpg',
      'film-en-US/still-10.jpg',
    ])
  })

  it('judges the film on the frames of the delivered films', async () => {
    const root = await videoWith([
      'review-pt-BR-1.jpg',
      'review-en-US-1.jpg',
      'film-en-US/still-1.jpg',
    ])
    const pictures = await gatePictures(videoId, 'approve-film', root)
    expect(pictures.map((p) => p.slice(root.length + videoId.length + 2))).toEqual([
      'review-pt-BR-1.jpg',
      'review-en-US-1.jpg',
    ])
  })

  it('has no pictures for the brief, nor for a video with no files yet', async () => {
    const root = await videoWith(['film-en-US/still-1.jpg'])
    expect(await gatePictures(videoId, 'approve-brief', root)).toEqual([])
    expect(
      await gatePictures('11111111-1111-4111-8111-111111111111', 'approve-storyboard', root),
    ).toEqual([])
  })

  it(`sends at most ${MAX_GATE_IMAGES} pictures`, async () => {
    const root = await videoWith(
      Array.from({ length: 30 }, (_, i) => `film-pt-BR/still-${i + 1}.jpg`),
    )
    const images = await gateImages(videoId, 'approve-storyboard', root)
    expect(images).toHaveLength(MAX_GATE_IMAGES)
    expect(images[0]).toEqual({
      data: Buffer.from('jpeg').toString('base64'),
      mimeType: 'image/jpeg',
    })
  })
})

describe('the pictures of an authored film', () => {
  const authoredState = (): VideoState => ({
    request: {
      videoId,
      kind: 'launch',
      productName: 'Acme Queue',
      brief: 'Launch it.',
      autopilot: true,
      method: 'author',
    },
    decisions: [],
    authored: {
      ...sampleAuthored,
      stills: VIDEO_LANGUAGES.flatMap((language) =>
        sampleAuthored.beats.map((beat, i) => ({
          language,
          beat: i,
          at: (beat.start + beat.end) / 2,
          file: `film-${language}/still-${i + 1}.jpg`,
        })),
      ),
    },
  })

  it('judges the storyboard on a still of each beat in each language', async () => {
    const state = authoredState()
    const root = await videoWith((state.authored?.stills ?? []).map((s) => s.file))

    const files = await gatePictures(
      videoId,
      'approve-storyboard',
      root,
      reviewPictures(state, 'approve-storyboard'),
    )

    expect(files.map((f) => f.slice(root.length + videoId.length + 2))).toEqual([
      'film-pt-BR/still-1.jpg',
      'film-pt-BR/still-2.jpg',
      'film-en-US/still-1.jpg',
      'film-en-US/still-2.jpg',
    ])
  })
})
