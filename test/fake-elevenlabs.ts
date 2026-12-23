import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/**
 * A speech server that answers ElevenLabs' `POST /v1/text-to-speech/{voice}/with-timestamps` with
 * a real MP3 (one second of tone made with ffmpeg in `dir`) and an alignment that spreads the text
 * over that second, and `POST /v1/music` with a low tone as long as asked. Point LoopReel at it
 * with `ELEVENLABS_BASE_URL=<url>/v1`.
 */
export async function startFakeElevenLabs(dir: string) {
  const mp3 = join(dir, 'tone.mp3')
  await run('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=330:duration=1',
    '-ac',
    '1',
    mp3,
  ])
  const audio = (await readFile(mp3)).toString('base64')
  const spoken: string[] = []
  const composed: { prompt: string; seconds: number }[] = []
  const server: Server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => (body += chunk.toString()))
    request.on('end', () => {
      if (request.method === 'POST' && /^\/v1\/music(\?|$)/.test(request.url ?? '')) {
        const parsed: unknown = JSON.parse(body)
        const prompt =
          typeof parsed === 'object' && parsed !== null && 'prompt' in parsed
            ? String(parsed.prompt)
            : ''
        const ms =
          typeof parsed === 'object' && parsed !== null && 'music_length_ms' in parsed
            ? Number(parsed.music_length_ms)
            : 10_000
        composed.push({ prompt, seconds: ms / 1000 })
        const track = join(dir, `music-${ms}.mp3`)
        run('ffmpeg', [
          '-v',
          'error',
          '-y',
          '-f',
          'lavfi',
          '-i',
          `sine=frequency=110:duration=${ms / 1000}`,
          '-ac',
          '2',
          track,
        ])
          .then(() => readFile(track))
          .then((audio) => {
            response.writeHead(200, { 'content-type': 'audio/mpeg' })
            response.end(audio)
          })
          .catch((error: unknown) => response.writeHead(500).end(String(error)))
        return
      }
      if (
        request.method !== 'POST' ||
        !/^\/v1\/text-to-speech\/[^/]+\/with-timestamps/.test(request.url ?? '')
      ) {
        response.writeHead(404).end(`fake ElevenLabs: no ${request.method} ${request.url}`)
        return
      }
      const parsed: unknown = JSON.parse(body)
      const text =
        typeof parsed === 'object' && parsed !== null && 'text' in parsed ? String(parsed.text) : ''
      spoken.push(text)
      const characters = [...text]
      const step = 0.9 / Math.max(1, characters.length)
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(
        JSON.stringify({
          audio_base64: audio,
          alignment: {
            characters,
            character_start_times_seconds: characters.map((_, i) => i * step),
            character_end_times_seconds: characters.map((_, i) => (i + 1) * step),
          },
        }),
      )
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string')
    throw new Error('fake ElevenLabs has no port')
  const { port }: AddressInfo = address
  return {
    url: `http://127.0.0.1:${port}`,
    spoken,
    composed,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
