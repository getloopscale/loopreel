/**
 * The scene-object stage: renders a physical object (sceneObjectSchema) to a still in Blender, on
 * a Modal sandbox that lives for this one render and has no network. The still then goes into a
 * scene through the `image` primitive.
 *
 * The sandbox image pins Blender 4.3.2 by the SHA-256 the Blender Foundation publishes, on a
 * Debian image pinned by digest, so the same description renders the same way next month.
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import {
  withEphemeralModalSandbox,
  type EphemeralModalSpec,
  type ModalClientLike,
} from 'loopzero-sandbox-modal'

import type { SpendLedger } from 'loopzero-sdk-budget'

import { sceneObjectSchema, type SceneObject } from '../../../shared/scene-object'
import { modalSandboxUsd, paidCall } from '../../platform/spend'
import { RenderError } from './render'

const BLENDER_URL = 'https://download.blender.org/release/Blender4.3/blender-4.3.2-linux-x64.tar.xz'
const BLENDER_SHA256 = '4da1c956673c0485e63054e563ee69198cc8f80d8157dd7592dffc8a6a5592e6'

/** The Modal app every scene-object sandbox belongs to. */
export const MODAL_APP = 'loopreel-scene-objects'

/** The longest one render may take, sandbox start included. */
const LIFETIME_MS = 20 * 60_000
const RENDER_TIMEOUT_MS = 15 * 60_000

export const BLENDER_SANDBOX: EphemeralModalSpec = {
  app: MODAL_APP,
  image: {
    from: 'debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e',
    commands: [
      // The X and GL libraries Blender links against, even when it runs without a display.
      'RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl xz-utils libxi6 libxxf86vm1 libxfixes3 libxrender1 libxkbcommon0 libgl1 libegl1 libsm6 libice6 && rm -rf /var/lib/apt/lists/*',
      `RUN curl -fsSL -o /tmp/blender.tar.xz ${BLENDER_URL} && echo "${BLENDER_SHA256}  /tmp/blender.tar.xz" | sha256sum -c - && mkdir -p /opt/blender && tar -xJf /tmp/blender.tar.xz -C /opt/blender --strip-components=1 && rm /tmp/blender.tar.xz`,
      'RUN mkdir -p /work',
    ],
  },
  cpu: 8,
  memoryMiB: 8192,
  lifetimeMs: LIFETIME_MS,
  workdir: '/work',
  network: 'blocked',
}

const BUILDER = resolve(process.env.LOOPREEL_ASSETS_DIR ?? 'assets', 'film', 'blender', 'object.py')

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** The width and height of a PNG, or undefined when the bytes are not one. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  const png = Buffer.from(bytes)
  if (png.length < 24 || !png.subarray(0, 8).equals(PNG_SIGNATURE)) return undefined
  if (png.toString('latin1', 12, 16) !== 'IHDR') return undefined
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
}

export type SceneObjectRender = { png: Buffer; seconds: number; costUsd: number }

const sandboxUsd = (seconds: number) =>
  modalSandboxUsd(seconds, BLENDER_SANDBOX.cpu ?? 1, BLENDER_SANDBOX.memoryMiB ?? 1024)

/**
 * Renders `object` and returns the PNG. The sandbox's whole lifetime is reserved under Modal's
 * monthly cap first, and what it really ran is recorded after, success or not. Throws a
 * RenderError naming Blender's last lines when it fails, and when what comes back is not a PNG
 * of the size asked for.
 */
export async function renderSceneObject(
  object: SceneObject,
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
    /** The clock the sandbox's seconds are measured with, in milliseconds. */
    now?: () => number
  },
): Promise<SceneObjectRender> {
  const spec = sceneObjectSchema.parse(object)
  const builder = await readFile(BUILDER)
  const started = now()
  const elapsed = () => (now() - started) / 1000
  const { png, seconds } = await paidCall(
    ledger,
    {
      provider: 'modal',
      worstUsd: sandboxUsd(LIFETIME_MS / 1000),
      tags: { ...tags, stage: 'scene-object' },
      costOfFailure: () => sandboxUsd(elapsed()),
    },
    async () => {
      const bytes = await withEphemeralModalSandbox(
        BLENDER_SANDBOX,
        async (sandbox) => {
          await sandbox.uploadFile('/work/object.py', builder)
          await sandbox.uploadFile('/work/object.json', JSON.stringify(spec))
          const ran = await sandbox.execute(
            '/opt/blender/blender -b --factory-startup -t 0 --python /work/object.py -- /work/object.json /work/object.png',
            { timeoutMs: RENDER_TIMEOUT_MS },
          )
          if (ran.timedOut)
            throw new RenderError(
              `Blender did not finish within ${RENDER_TIMEOUT_MS / 60_000} minutes`,
            )
          if (ran.exitCode !== 0) {
            const tail = `${ran.stdout}\n${ran.stderr}`.trim().split('\n').slice(-15).join('\n')
            throw new RenderError(`Blender exited with ${ran.exitCode}:\n${tail}`)
          }
          return Buffer.from(
            await sandbox.readFileBytes('/work/object.png', { maxBytes: 64 << 20 }),
          )
        },
        { client, signal },
      )
      // Measured once, so the cost booked and the cost returned are the same number.
      const ran = elapsed()
      return { result: { png: bytes, seconds: ran }, costUsd: sandboxUsd(ran) }
    },
  )
  const size = pngSize(png)
  if (!size) throw new RenderError('Blender returned a file that is not a PNG')
  if (size.width !== spec.width || size.height !== spec.height)
    throw new RenderError(
      `Blender rendered ${size.width}x${size.height}, expected ${spec.width}x${spec.height}`,
    )
  return { png, seconds, costUsd: sandboxUsd(seconds) }
}
