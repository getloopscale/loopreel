/**
 * Renders a scene object (src/shared/scene-object.ts) on Modal and writes the PNG:
 *
 *   npm run render:object -- test/fixtures/orbita-lamp.json orbita.png
 *
 * It uses the Modal credentials of this machine (~/.modal.toml or MODAL_TOKEN_ID and
 * MODAL_TOKEN_SECRET) and costs one short CPU sandbox.
 */
import { readFile, writeFile } from 'node:fs/promises'

import { ModalClient } from 'modal'

import { sceneObjectSchema } from '../src/shared/scene-object'
import { renderSceneObject } from '../src/server/film/scene-object'

const [source, output] = process.argv.slice(2)
if (!source || !output) {
  console.error('usage: npm run render:object -- <object.json> <out.png>')
  process.exit(2)
}

const object = sceneObjectSchema.parse(JSON.parse(await readFile(source, 'utf8')))
const client = new ModalClient()
try {
  const { png, seconds } = await renderSceneObject(object, { client })
  await writeFile(output, png)
  console.log(`${output}: ${object.width}x${object.height}, ${seconds.toFixed(1)} s on Modal`)
} finally {
  client.close()
}
