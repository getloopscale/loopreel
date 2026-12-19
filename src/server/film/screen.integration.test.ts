import { mkdtemp, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { drawScreen } from './screen'
import { pngSize } from './scene-object'

const queue = `<style>
.app { display: grid; grid-template-columns: 320px 1fr; height: 100%; }
.side { background: var(--raised); padding: 24px; font-size: 14px; }
.main { padding: 56px; }
h1 { font-size: 24px; margin: 0 0 24px; }
.row { display: flex; justify-content: space-between; padding: 12px; border: 1px solid var(--outline); border-radius: 8px; font-size: 14px; }
.note { font-size: 10px; }
</style>
<div class="app"><nav class="side">Queue</nav><main class="main">
<h1 data-name="title">Drafts to review</h1>
<div class="row" data-name="first-draft"><span>Launch post</span><span data-name="approve">Approve</span></div>
<p class="note">Updated just now</p>
</main></div>`

describe('drawScreen', { timeout: 120_000 }, () => {
  it('lays the screen out at the size of a desktop app, draws it at twice the safe area and places its named elements in the film', async () => {
    const output = join(await mkdtemp(join(tmpdir(), 'loopreel-screen-')), 'screen-queue.png')

    const drawn = await drawScreen({ name: 'queue', html: queue }, '16:9', 'dark', output)

    expect(pngSize(await readFile(output))).toEqual({ width: 3360, height: 1680 })
    // 1440 css px across the 1680 px safe area: each css px is 7/6 of a film px.
    expect(drawn.elements.title?.x).toBe(Math.round(120 + ((320 + 56) * 7) / 6))
    expect(drawn.elements.title?.y).toBeGreaterThanOrEqual(Math.round(120 + (56 * 7) / 6))
    expect(Object.keys(drawn.elements)).toEqual(['title', 'first-draft', 'approve'])
    expect(drawn.problems).toEqual([
      '"Updated just now" is set at 10 px; text on a screen is at least 12 px',
    ])
  })

  it('flags content that spills out of its box', async () => {
    const output = join(await mkdtemp(join(tmpdir(), 'loopreel-screen-')), 'screen-tall.png')
    const html = '<div data-name="list" style="height: 2000px; font-size: 24px">Long list</div>'

    const drawn = await drawScreen({ name: 'tall', html }, '16:9', 'dark', output)

    expect(drawn.problems[0]).toMatch(/^the content spills out of its 1440 x 720 box/)
  })

  it('reaches no network, whatever the markup asks for', async () => {
    let hits = 0
    const server = createServer((_req, res) => {
      hits++
      res.end('x')
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : 0
    const output = join(await mkdtemp(join(tmpdir(), 'loopreel-screen-')), 'screen-leak.png')
    const html = `<style>.a { background: url(http://127.0.0.1:${port}/bg) }</style><img src="http://127.0.0.1:${port}/img"><script>fetch('http://127.0.0.1:${port}/js')</script><div class="a" data-name="a" style="font-size: 24px">a</div>`

    try {
      await drawScreen({ name: 'leak', html }, '16:9', 'dark', output)
    } finally {
      server.close()
    }

    expect(hits).toBe(0)
  })
})
