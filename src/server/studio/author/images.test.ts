import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createMemorySpendLedger } from 'loopzero-sdk-budget'
import { describe, expect, it } from 'vitest'

import { fakeModal } from '../../platform/fake-modal'
import { ART, makeImagesTool, MOST_IMAGE_ASKS } from './film-author'
import {
  generateImages,
  IMAGE_SANDBOX,
  IMAGE_SIZES,
  imageRequestSchema,
  isWebp,
  type MakeImages,
} from './images'

const asks = [
  { id: 'desk-at-dawn', prompt: 'warm editorial illustration of a desk at dawn, no text' },
  { id: 'bell', prompt: 'studio shot of a ceramic bell on warm grey, no text', aspect: '1:1' },
] as const

/** The first bytes of a WebP file, enough for the check. */
const webpHead = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')])

function writesImages(files: Map<string, Uint8Array>) {
  for (const { id } of asks) files.set(`/work/out/${id}.webp`, webpHead)
  return { code: 0 }
}

describe('imageRequestSchema', () => {
  it('fills in the frame shape and seed', () => {
    const [first] = imageRequestSchema.parse([asks[0]])
    expect(first).toMatchObject({ aspect: '16:9', seed: 0 })
  })

  it('refuses the same id twice', () => {
    const twice = imageRequestSchema.safeParse([asks[0], asks[0]])
    expect(twice.success).toBe(false)
    expect(twice.error?.issues[0]?.message).toBe('desk-at-dawn is asked for twice')
  })

  it('refuses an id that is not a plain file name', () => {
    expect(imageRequestSchema.safeParse([{ ...asks[0], id: '../index' }]).success).toBe(false)
  })

  it('refuses more images than one sandbox draws', () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ ...asks[0], id: `image-${i}` }))
    expect(imageRequestSchema.safeParse(many).success).toBe(false)
  })
})

describe('isWebp', () => {
  it('tells a WebP file from a PNG', () => {
    expect(isWebp(webpHead)).toBe(true)
    expect(isWebp(Buffer.from('\x89PNG\r\n\x1a\n0000', 'latin1'))).toBe(false)
  })
})

describe('generateImages', () => {
  it('draws in an H100 sandbox with no network', async () => {
    const modal = fakeModal('/work/image.py', writesImages)
    await generateImages([...asks], { client: modal.client, ledger: createMemorySpendLedger() })
    expect(modal.seen.params?.gpu).toBe('H100')
    expect(IMAGE_SANDBOX.network).toBe('blocked')
    expect(modal.seen.params?.blockNetwork).toBe(true)
    expect(modal.seen.terminated).toBe(true)
  })

  it('asks the model for the size of each frame shape', async () => {
    const modal = fakeModal('/work/image.py', writesImages)
    await generateImages([...asks], { client: modal.client, ledger: createMemorySpendLedger() })
    const sent = modal.files.get('/work/images.json')
    const request = JSON.parse(Buffer.from(sent ?? new Uint8Array()).toString())
    expect(request.images.map((i: { width: number }) => i.width)).toEqual([
      IMAGE_SIZES['16:9'].width,
      IMAGE_SIZES['1:1'].width,
    ])
  })

  it('returns one WebP per image, in the order asked', async () => {
    const modal = fakeModal('/work/image.py', writesImages)
    const drawn = await generateImages([...asks], {
      client: modal.client,
      ledger: createMemorySpendLedger(),
    })
    expect(drawn.map((d) => d.id)).toEqual(['desk-at-dawn', 'bell'])
  })

  it('refuses an image that is not a WebP file', async () => {
    const modal = fakeModal('/work/image.py', (files) => {
      files.set('/work/out/desk-at-dawn.webp', webpHead)
      files.set('/work/out/bell.webp', Buffer.from('not a picture'))
      return { code: 0 }
    })
    await expect(
      generateImages([...asks], { client: modal.client, ledger: createMemorySpendLedger() }),
    ).rejects.toThrow('the image bell is not a WebP file')
  })

  it("names Qwen-Image's error and still ends the sandbox", async () => {
    const modal = fakeModal('/work/image.py', () => ({ code: 1, stderr: 'CUDA out of memory' }))
    await expect(
      generateImages([...asks], { client: modal.client, ledger: createMemorySpendLedger() }),
    ).rejects.toThrow(/Qwen-Image exited with 1:\n[\s\S]*CUDA out of memory/)
    expect(modal.seen.terminated).toBe(true)
  })

  it('records the GPU, cores and memory a failed run used', async () => {
    const ledger = createMemorySpendLedger()
    const modal = fakeModal('/work/image.py', () => ({ code: 1 }))
    let ms = 0
    const now = () => (ms += 60_000)
    await expect(generateImages([...asks], { client: modal.client, ledger, now })).rejects.toThrow()
    // 60 s of an H100 (0.001192/s), 4 cores (0.00003942/s each) and 64 GiB (0.00000667/s each).
    expect(await ledger.spent('modal', 'utc-month')).toBeCloseTo(
      60 * (0.001192 + 4 * 0.00003942 + 64 * 0.00000667),
      7,
    )
  })
})

describe('makeImagesTool', () => {
  const drawsHeads: MakeImages = async (asked) => asked.map(({ id }) => ({ id, webp: webpHead }))

  it('saves each image in art/ and shows it to the author with its path', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'images-'))
    const shown = await makeImagesTool(dir, drawsHeads).handler({ images: [...asks] })
    expect(await readFile(join(dir, ART, 'bell.webp'))).toEqual(webpHead)
    expect(Array.isArray(shown)).toBe(true)
    const parts = Array.isArray(shown) ? shown : []
    expect(parts.filter((part) => part.type === 'text').map((part) => part.text)).toEqual([
      `${ART}/desk-at-dawn.webp`,
      `${ART}/bell.webp`,
    ])
    expect(parts.filter((part) => part.type === 'image')).toHaveLength(2)
  })

  it(`refuses after ${MOST_IMAGE_ASKS} asks on one film`, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'images-'))
    let calls = 0
    const tool = makeImagesTool(dir, async (asked) => {
      calls += 1
      return drawsHeads(asked)
    })
    for (let i = 0; i < MOST_IMAGE_ASKS; i++) await tool.handler({ images: [asks[0]] })
    expect(await tool.handler({ images: [asks[0]] })).toMatch(
      /^No images were drawn: you have used all 3 image calls/,
    )
    expect(calls).toBe(MOST_IMAGE_ASKS)
  })

  it('tells the author what failed instead of throwing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'images-'))
    const tool = makeImagesTool(dir, async () => {
      throw new Error('Qwen-Image exited with 1')
    })
    expect(await tool.handler({ images: [asks[0]] })).toBe(
      'No images were drawn: Qwen-Image exited with 1',
    )
  })
})
