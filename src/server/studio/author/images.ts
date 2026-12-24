/**
 * Images for a film: illustrations, objects, textures and grounds drawn by Qwen-Image in a Modal
 * GPU sandbox. Product screens, UI, logos and words are never drawn here: the author builds them
 * in HTML, where they stay legible and true to the product.
 *
 * Qwen-Image is Apache-2.0, and its weights are pinned to the revision reviewed on 2026-12-24.
 * In a blind test that day the owner judged it level with Gemini 2.5 Flash Image on an
 * illustration and a ground, and better on an object (#56). The sandbox image downloads the
 * weights while it is built; the sandbox that draws runs with no network and no credentials, and
 * only the pictures come back.
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import {
  type EphemeralModalSpec,
  type ModalClientLike,
  withEphemeralModalSandbox,
} from 'loopzero-sandbox-modal'
import type { SpendLedger } from 'loopzero-sdk-budget'
import { z } from 'zod'

import { modalClient } from '../../platform/modal'
import { MODAL_GPU_USD, modalSandboxUsd, paidCall, spendLedger } from '../../platform/spend'

export class ImageError extends Error {
  override name = 'ImageError'
}

const QWEN_IMAGE = 'Qwen/Qwen-Image'
const QWEN_IMAGE_REVISION = '75e0b4be04f60ec59a75f475837eced720f823b6'

/** The Modal app every image sandbox belongs to. */
export const IMAGE_APP = 'loopreel-images'

const LIFETIME_MS = 30 * 60_000
const GENERATE_TIMEOUT_MS = 20 * 60_000
const IMAGE_GPU = 'H100'

export const IMAGE_SANDBOX: EphemeralModalSpec = {
  app: IMAGE_APP,
  image: {
    from: 'python:3.11-slim-bookworm@sha256:239247b4474bd06f64928957080b8b3f0e6b889288c1d1c9cbe77ad489628254',
    commands: [
      'RUN pip install --no-cache-dir torch==2.5.1 diffusers==0.35.1 transformers==4.56.1 accelerate==1.10.1 safetensors==0.6.2 huggingface_hub==0.34.4 hf_transfer==0.1.9 pillow==11.3.0',
      `RUN HF_HUB_ENABLE_HF_TRANSFER=1 python -c "from huggingface_hub import snapshot_download; snapshot_download('${QWEN_IMAGE}', revision='${QWEN_IMAGE_REVISION}', local_dir='/opt/qwen-image')"`,
      'ENV HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 QWEN_IMAGE_DIR=/opt/qwen-image',
      'RUN mkdir -p /work',
    ],
  },
  gpu: IMAGE_GPU,
  cpu: 4,
  memoryMiB: 65536,
  lifetimeMs: LIFETIME_MS,
  workdir: '/work',
  network: 'blocked',
}

const GENERATOR = resolve(process.env.LOOPREEL_ASSETS_DIR ?? 'assets', 'film', 'image', 'image.py')

/** The frame shapes Qwen-Image's model card lists, at the sizes it was trained for. */
export const IMAGE_SIZES = {
  '16:9': { width: 1664, height: 928 },
  '9:16': { width: 928, height: 1664 },
  '1:1': { width: 1328, height: 1328 },
  '4:3': { width: 1472, height: 1140 },
  '3:4': { width: 1140, height: 1472 },
} as const
const ASPECTS = ['16:9', '9:16', '1:1', '4:3', '3:4'] as const

/** The most images one sandbox draws: the model takes about a minute to load, then 33 s each. */
export const MOST_IMAGES = 4

export const imageAskSchema = z.object({
  /** The file name, without extension: the image is saved as `art/<id>.webp`. */
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'lowercase letters, digits and hyphens, at most 40'),
  /** What the image shows, its style, light and palette, and where it leaves room. */
  prompt: z.string().trim().min(20).max(800),
  aspect: z.enum(ASPECTS).default('16:9'),
  /** The same seed and prompt give the same image. */
  seed: z.number().int().nonnegative().default(0),
})
export type ImageAsk = z.input<typeof imageAskSchema>

export const imageRequestSchema = z
  .array(imageAskSchema)
  .min(1)
  .max(MOST_IMAGES)
  .superRefine((asks, ctx) => {
    const ids = asks.map((ask) => ask.id)
    for (const [i, id] of ids.entries())
      if (ids.indexOf(id) !== i)
        ctx.addIssue({ code: 'custom', path: [i, 'id'], message: `${id} is asked for twice` })
  })

export type DrawnImage = { id: string; webp: Buffer }

/** Draws images and returns each as WebP bytes. */
export type MakeImages = (asks: ImageAsk[], signal?: AbortSignal) => Promise<DrawnImage[]>

const sandboxUsd = (seconds: number) =>
  modalSandboxUsd(seconds, IMAGE_SANDBOX.cpu ?? 1, IMAGE_SANDBOX.memoryMiB ?? 1024) +
  seconds * MODAL_GPU_USD[IMAGE_GPU]

/** A WebP file starts with RIFF and names WEBP at byte 8. */
export function isWebp(bytes: Buffer): boolean {
  return bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP'
}

/**
 * Draws the asked images with Qwen-Image in one Modal sandbox. Its whole lifetime is reserved
 * under Modal's monthly cap first, and what it ran is recorded after, success or not.
 */
export async function generateImages(
  asks: ImageAsk[],
  {
    client,
    ledger,
    signal,
    tags,
    now = Date.now,
  }: {
    client: ModalClientLike
    ledger: SpendLedger
    signal?: AbortSignal
    tags?: Record<string, string>
    now?: () => number
  },
): Promise<DrawnImage[]> {
  const images = imageRequestSchema.parse(asks).map((ask) => ({
    id: ask.id,
    prompt: ask.prompt,
    seed: ask.seed,
    ...IMAGE_SIZES[ask.aspect],
  }))
  const generator = await readFile(GENERATOR)
  const started = now()
  const elapsed = () => (now() - started) / 1000
  return paidCall(
    ledger,
    {
      provider: 'modal',
      worstUsd: sandboxUsd(LIFETIME_MS / 1000),
      tags: { ...tags, stage: 'images' },
      costOfFailure: () => sandboxUsd(elapsed()),
    },
    async () => {
      const drawn = await withEphemeralModalSandbox(
        IMAGE_SANDBOX,
        async (sandbox) => {
          await sandbox.uploadFile('/work/image.py', generator)
          await sandbox.uploadFile('/work/images.json', JSON.stringify({ images }))
          const ran = await sandbox.execute('python /work/image.py /work/images.json', {
            timeoutMs: GENERATE_TIMEOUT_MS,
          })
          if (ran.timedOut)
            throw new ImageError(
              `Qwen-Image did not finish within ${GENERATE_TIMEOUT_MS / 60_000} minutes`,
            )
          if (ran.exitCode !== 0) {
            const tail = `${ran.stdout}\n${ran.stderr}`.trim().split('\n').slice(-15).join('\n')
            throw new ImageError(`Qwen-Image exited with ${ran.exitCode}:\n${tail}`)
          }
          const out: DrawnImage[] = []
          for (const { id } of images) {
            const webp = Buffer.from(
              await sandbox.readFileBytes(`/work/out/${id}.webp`, { maxBytes: 16 << 20 }),
            )
            if (!isWebp(webp)) throw new ImageError(`the image ${id} is not a WebP file`)
            out.push({ id, webp })
          }
          return out
        },
        { client, signal },
      )
      return { result: drawn, costUsd: sandboxUsd(elapsed()) }
    },
  )
}

/** Draws with Qwen-Image on Modal, with the process's Modal client and spend ledger. */
export const modalImages: MakeImages = (asks, signal) =>
  generateImages(asks, {
    client: modalClient(),
    ledger: spendLedger(),
    ...(signal ? { signal } : {}),
  })
