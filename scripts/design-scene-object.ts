/**
 * Asks the art director to design a scene object, renders it on Modal and writes the PNG and the
 * design beside it:
 *
 *   npm run design:object -- "<product>" "<what the object is>" out.png
 *
 * It runs the studio model (log in once with `npm run login:chatgpt`), uses this machine's Modal
 * credentials, and books the render under LoopReel's Modal cap in the ledger at DATABASE_URL.
 */
import { writeFile } from 'node:fs/promises'

import { ModalClient } from 'modal'

import { capOf, spendLedger } from '../src/server/spend'
import { runStudioBot } from '../src/server/studio/ask'
import { makeSceneObject } from '../src/server/studio/object-design'

const [productName, subject, output] = process.argv.slice(2)
if (!productName || !subject || !output?.endsWith('.png')) {
  console.error('usage: npm run design:object -- "<product>" "<what the object is>" <out.png>')
  process.exit(2)
}

const ledger = spendLedger()
const client = new ModalClient()
try {
  const { design, render } = await makeSceneObject(
    { productName, subject },
    { run: runStudioBot, client, ledger },
  )
  await writeFile(output, render.png)
  await writeFile(output.replace(/\.png$/, '.json'), `${JSON.stringify(design, null, 2)}\n`)
  const spent = await ledger.spent('modal', 'utc-month')
  console.log(
    `${output}: ${design.parts.length} parts, ${render.seconds.toFixed(1)} s on Modal, ` +
      `${render.costUsd.toFixed(4)} USD; Modal this month ${spent.toFixed(4)} of ${capOf('modal').capUsd} USD`,
  )
} finally {
  client.close()
}
