/**
 * Renders a scene object (src/shared/scene-object.ts) on Modal and writes the PNG:
 *
 *   npm run render:object -- assets/film/blender/example-lamp.json orbita.png
 *
 * It uses the Modal credentials of this machine (~/.modal.toml or MODAL_TOKEN_ID and
 * MODAL_TOKEN_SECRET), costs one short CPU sandbox, and books it under LoopReel's Modal cap in the
 * ledger at DATABASE_URL.
 */
import { readFile, writeFile } from 'node:fs/promises'

import { ModalClient } from 'modal'

import { sceneObjectSchema } from '../src/shared/scene-object'
import { renderSceneObject } from '../src/server/film/scene-object'
import { capOf, spendLedger } from '../src/server/spend'

const [source, output] = process.argv.slice(2)
if (!source || !output) {
  console.error('usage: npm run render:object -- <object.json> <out.png>')
  process.exit(2)
}

const object = sceneObjectSchema.parse(JSON.parse(await readFile(source, 'utf8')))
const ledger = spendLedger()
const client = new ModalClient()
try {
  const { png, seconds, costUsd } = await renderSceneObject(object, {
    client,
    ledger,
    tags: { source: 'render:object' },
  })
  await writeFile(output, png)
  const spent = await ledger.spent('modal', 'utc-month')
  console.log(
    `${output}: ${object.width}x${object.height}, ${seconds.toFixed(1)} s on Modal, ` +
      `${costUsd.toFixed(4)} USD; Modal this month ${spent.toFixed(4)} of ${capOf('modal').capUsd} USD`,
  )
} finally {
  client.close()
}
