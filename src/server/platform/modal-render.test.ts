import { readFile } from 'node:fs/promises'

import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { RENDER_PACKAGES } from './modal-render'

const lockSchema = z.object({
  packages: z.record(z.string(), z.object({ version: z.string().optional() })),
})

describe('the render image on Modal', () => {
  it('installs the render dependencies at the versions the lockfile resolves', async () => {
    const lock = lockSchema.parse(JSON.parse(await readFile('package-lock.json', 'utf8')))

    for (const [name, version] of Object.entries(RENDER_PACKAGES))
      expect({ name, version }).toEqual({
        name,
        version: lock.packages[`node_modules/${name}`]?.version,
      })
  })
})
