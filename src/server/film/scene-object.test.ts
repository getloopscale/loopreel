import type {
  ModalClientLike,
  ModalSandbox,
  ModalSandboxCreateParams,
} from 'loopzero-sandbox-modal'
import { createMemorySpendLedger, SpendCapExceededError } from 'loopzero-sdk-budget'
import { describe, expect, it } from 'vitest'

import lamp from '../../../assets/film/blender/example-lamp.json'
import { sceneObjectSchema } from '../../shared/scene-object'
import { BLENDER_SANDBOX, pngSize, renderSceneObject } from './scene-object'

/** The first bytes of a PNG of the given size: signature and IHDR. */
function pngHead(width: number, height: number) {
  const head = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head)
  head.writeUInt32BE(13, 8)
  head.write('IHDR', 12, 'latin1')
  head.writeUInt32BE(width, 16)
  head.writeUInt32BE(height, 20)
  return head
}

async function* lines(text: string) {
  if (text) yield text
}

/**
 * A Modal client whose one sandbox keeps files in memory and answers the Blender command with
 * `blender`. It records what the stage asked Modal for.
 */
function fakeModal(blender: (files: Map<string, Uint8Array>) => { code: number; stderr?: string }) {
  const seen: {
    commands: string[][]
    params?: ModalSandboxCreateParams
    dockerfile: string[]
    terminated: boolean
  } = {
    commands: [],
    dockerfile: [],
    terminated: false,
  }
  const files = new Map<string, Uint8Array>()
  const sandbox: ModalSandbox = {
    sandboxId: 'sb-test',
    filesystem: {
      writeBytes: async (data, path) => void files.set(path, data),
      readBytes: async (path) => {
        const data = files.get(path)
        if (!data) throw new Error(`no such file ${path}`)
        return data
      },
    },
    poll: async () => (seen.terminated ? 0 : null),
    exec: async (command) => {
      seen.commands.push(command)
      const answer = command.join(' ').includes('/opt/blender/blender')
        ? blender(files)
        : { code: 0 }
      return {
        stdout: lines(''),
        stderr: lines(answer.stderr ?? ''),
        wait: async () => answer.code,
      }
    },
    terminate: async () => {
      seen.terminated = true
    },
  }
  const image = {
    dockerfileCommands(commands: string[]) {
      seen.dockerfile.push(...commands)
      return image
    },
  }
  const client: ModalClientLike = {
    apps: { fromName: async () => ({}) },
    images: { fromRegistry: () => image },
    secrets: { fromName: async () => ({}) },
    volumes: { fromName: async () => ({}) },
    sandboxes: {
      create: async (_app, _image, params) => {
        seen.params = params
        return sandbox
      },
      fromId: async () => sandbox,
    },
    functions: {
      fromName: async () => {
        throw new Error('not used')
      },
    },
  }
  return { client, seen, files }
}

const object = sceneObjectSchema.parse(lamp)

describe('sceneObjectSchema', () => {
  it('accepts the lamp of the LoopScale film', () => {
    expect(object.parts).toHaveLength(11)
    expect(object.camera.lens).toBe(76)
  })

  it('refuses a part made of a material that was never defined', () => {
    const result = sceneObjectSchema.safeParse({
      ...lamp,
      parts: [{ kind: 'sphere', radius: 1, at: [0, 0, 1], material: 'gold' }],
    })
    expect(result.error?.issues.map((issue) => issue.message)).toContain(
      'part 0 uses material "gold", which is not defined',
    )
  })

  it('refuses a second material past the end of its profile', () => {
    const result = sceneObjectSchema.safeParse({
      ...lamp,
      parts: [
        {
          kind: 'lathe',
          profile: [
            [0, 0],
            [1, 1],
          ],
          material: 'cream',
          second: { material: 'opal', fromSegment: 1 },
        },
      ],
    })
    expect(result.error?.issues.map((issue) => issue.message)).toContain('part 0 has 1 segments')
  })
})

describe('pngSize', () => {
  it('reads the size of a PNG', () => {
    expect(pngSize(pngHead(1100, 1240))).toEqual({ width: 1100, height: 1240 })
  })

  it('says a JPEG is not a PNG', () => {
    expect(pngSize(Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...new Array(30).fill(0)]))).toBeUndefined()
  })
})

describe('renderSceneObject', () => {
  it('renders in a sandbox with no network and ends it afterwards', async () => {
    const modal = fakeModal((files) => {
      files.set('/work/object.png', pngHead(1100, 1240))
      return { code: 0 }
    })
    const { png } = await renderSceneObject(object, {
      client: modal.client,
      ledger: createMemorySpendLedger(),
    })
    expect(pngSize(png)).toEqual({ width: 1100, height: 1240 })
    expect(modal.seen.params?.blockNetwork).toBe(true)
    expect(modal.seen.terminated).toBe(true)
  })

  it("hands Blender the description it validated and LoopReel's own builder", async () => {
    const modal = fakeModal((files) => {
      files.set('/work/object.png', pngHead(1100, 1240))
      return { code: 0 }
    })
    await renderSceneObject(object, { client: modal.client, ledger: createMemorySpendLedger() })
    expect(JSON.parse(Buffer.from(modal.files.get('/work/object.json') ?? []).toString())).toEqual(
      object,
    )
    expect(Buffer.from(modal.files.get('/work/object.py') ?? []).toString()).toContain('def lathe(')
  })

  it('pins Blender by its published checksum', () => {
    expect(BLENDER_SANDBOX.image.commands?.join('\n')).toContain(
      '4da1c956673c0485e63054e563ee69198cc8f80d8157dd7592dffc8a6a5592e6  /tmp/blender.tar.xz" | sha256sum -c -',
    )
    expect(BLENDER_SANDBOX.image.from).toMatch(/@sha256:[0-9a-f]{64}$/)
  })

  it("names Blender's error and still ends the sandbox", async () => {
    const modal = fakeModal(() => ({ code: 2, stderr: "object.py: part 3 is a 'cone'" }))
    await expect(
      renderSceneObject(object, { client: modal.client, ledger: createMemorySpendLedger() }),
    ).rejects.toThrow("Blender exited with 2:\nobject.py: part 3 is a 'cone'")
    expect(modal.seen.terminated).toBe(true)
  })

  it('refuses a still of the wrong size', async () => {
    const modal = fakeModal((files) => {
      files.set('/work/object.png', pngHead(550, 620))
      return { code: 0 }
    })
    await expect(
      renderSceneObject(object, { client: modal.client, ledger: createMemorySpendLedger() }),
    ).rejects.toThrow('Blender rendered 550x620, expected 1100x1240')
  })

  it('refuses before any sandbox exists when the month has no room left', async () => {
    const ledger = createMemorySpendLedger()
    await ledger.reserve({ key: 'modal', costUsd: 19.8 }, { capUsd: 20, period: 'utc-month' })
    const modal = fakeModal(() => ({ code: 0 }))
    await expect(renderSceneObject(object, { client: modal.client, ledger })).rejects.toThrow(
      SpendCapExceededError,
    )
    expect(modal.seen.params).toBeUndefined()
  })

  it('records what the sandbox ran, not its whole lifetime', async () => {
    const ledger = createMemorySpendLedger()
    const modal = fakeModal((files) => {
      files.set('/work/object.png', pngHead(1100, 1240))
      return { code: 0 }
    })
    const { costUsd } = await renderSceneObject(object, { client: modal.client, ledger })
    const spent = await ledger.spent('modal', 'utc-month')
    expect(spent).toBeCloseTo(costUsd, 9)
    // The 20 minute lifetime that was reserved would have been about 0.44 USD.
    expect(spent).toBeLessThan(0.01)
  })

  it('records the time a failed render ran', async () => {
    const ledger = createMemorySpendLedger()
    const modal = fakeModal(() => ({ code: 1, stderr: 'Segmentation fault' }))
    // A clock that moves 30 s each time it is read: the render failed 30 s after it started.
    let ms = 0
    const now = () => (ms += 30_000)
    await expect(renderSceneObject(object, { client: modal.client, ledger, now })).rejects.toThrow(
      'Blender exited with 1',
    )
    // 30 s of 8 cores and 8 GiB at Modal's sandbox prices.
    expect(await ledger.spent('modal', 'utc-month')).toBeCloseTo(0.0110616, 7)
  })
})
