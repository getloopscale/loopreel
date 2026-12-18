import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { gateImages, gatePictures, MAX_GATE_IMAGES } from './gate-material'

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
