import { execFile } from 'node:child_process'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { withEphemeralModalSandbox } from 'loopzero-sandbox-modal'

import { DELIVERED_SUPERSAMPLE, type RenderPictures } from '../studio/author/stages'
import { modalClient } from './modal'

const run = promisify(execFile)

/**
 * The render's own dependencies, at the versions package-lock.json resolves, installed once in the
 * image. A test keeps them equal to the lockfile.
 */
export const RENDER_PACKAGES = {
  tsx: '4.23.16',
  zod: '4.6.7',
  'puppeteer-core': '25.19.0',
} as const

/** The render package's source, read from the repository and run in the sandbox as it is. */
const RENDER_SOURCE = fileURLToPath(new URL('../../../packages/render/src/', import.meta.url))

const IMAGE = {
  from: 'node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e',
  commands: [
    'RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg wget ca-certificates && wget -q -O /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb && apt-get install -y --no-install-recommends /tmp/chrome.deb && rm /tmp/chrome.deb && rm -rf /var/lib/apt/lists/*',
    `RUN mkdir -p /render/src /film && cd /render && npm init -y >/dev/null && npm install --no-audit --no-fund ${Object.entries(
      RENDER_PACKAGES,
    )
      .map(([name, version]) => `${name}@${version}`)
      .join(' ')}`,
  ],
}

/** What the film folder sends: the page and what it loads, not the renders, stills or sounds. */
const LEFT_BEHIND = ['*.mp4', '*.mp3', '*.wav', '*.jpg', '*.bak', '.looks', '.render-*', 'film-*']

/** A render on Modal that did not deliver its MP4. */
export class ModalRenderError extends Error {
  override name = 'ModalRenderError'
}

/**
 * Renders a film's pictures in a Modal sandbox of `cpu` cores, one browser per core, so the
 * machine that runs the studio does not draw 60 frames a second itself. The sandbox has no
 * network: it gets the render package's source and the film folder, and sends back each MP4.
 */
export function modalFilmRenderer(
  options: { cpu?: number; memoryMiB?: number; lifetimeMs?: number } = {},
): RenderPictures {
  // A delivered film is drawn at twice the size, about four times the capture of a plain one.
  const { cpu = 8, memoryMiB = 16_384, lifetimeMs = 60 * 60_000 } = options
  return async (page, pictures, signal) => {
    const source = await renderSource()
    const { stdout: film } = await run(
      'tar',
      ['-cz', '-C', dirname(page), ...LEFT_BEHIND.map((pattern) => `--exclude=${pattern}`), '.'],
      { encoding: 'buffer', maxBuffer: 256 << 20 },
    )
    await withEphemeralModalSandbox(
      { app: 'loopreel-render', image: IMAGE, cpu, memoryMiB, lifetimeMs, workdir: '/render' },
      async (sandbox) => {
        const sh = async (command: string) => {
          const ran = await sandbox.execute(command, { timeoutMs: lifetimeMs - 60_000 })
          if (ran.exitCode !== 0 || ran.timedOut) {
            const tail = `${ran.stdout}\n${ran.stderr}`.trim().split('\n').slice(-20).join('\n')
            throw new ModalRenderError(
              `the render sandbox failed (${ran.timedOut ? 'timed out' : `exit ${ran.exitCode}`}) on ${command}:\n${tail}`,
            )
          }
          return ran.stdout
        }
        await sandbox.uploadFile('/render/package.json', '{ "type": "module" }')
        for (const [name, text] of source) await sandbox.uploadFile(`/render/src/${name}`, text)
        await sandbox.uploadFile('/film.tgz', film)
        await sh('tar -xzf /film.tgz -C /film')
        const remotePage = `/film/${basename(page)}`
        for (const { language, output } of pictures) {
          const remote = `/film/picture-${language}.mp4`
          await sh(
            `npx tsx src/cli.ts ${remotePage} ${remote} ${language} ${cpu} ${DELIVERED_SUPERSAMPLE}`,
          )
          const bytes = await sandbox.readFileBytes(remote, { maxBytes: 512 << 20 })
          await mkdir(dirname(output), { recursive: true })
          await writeFile(output, bytes)
        }
      },
      { client: modalClient(), ...(signal ? { signal } : {}) },
    )
  }
}

/** The render package's TypeScript files, by name. */
async function renderSource(): Promise<[string, string][]> {
  const names = await readdir(RENDER_SOURCE).catch((error: unknown) => {
    throw new ModalRenderError(
      `the render package's source is not at ${RENDER_SOURCE}, so it cannot be sent to Modal`,
      { cause: error },
    )
  })
  const files = names.filter((name) => name.endsWith('.ts'))
  return Promise.all(
    files.map(async (name): Promise<[string, string]> => [
      name,
      await readFile(join(RENDER_SOURCE, name), 'utf8'),
    ]),
  )
}
