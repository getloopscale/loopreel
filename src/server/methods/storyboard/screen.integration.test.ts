import { mkdtemp, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { describe, expect, it } from 'vitest'

import { drawScreen } from './screen'
import { pngSize } from './scene-object'

const run = promisify(execFile)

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
  it('lays the screen out at the size of a desktop app, draws it at twice its box in the film and places its named elements there', async () => {
    const output = join(await mkdtemp(join(tmpdir(), 'loopreel-screen-')), 'screen-queue.png')

    const drawn = await drawScreen({ name: 'queue', html: queue }, '16:9', 'dark', output)

    expect(pngSize(await readFile(output))).toEqual({ width: 2960, height: 1480 })
    // 1280 css px across a 1480 px box at x 220, y 189.
    expect(drawn.elements.title?.x).toBe(Math.round(220 + ((320 + 56) * 1480) / 1280))
    expect(drawn.elements.title?.y).toBeGreaterThanOrEqual(Math.round(189 + (56 * 1480) / 1280))
    expect(Object.keys(drawn.elements)).toEqual(['title', 'first-draft', 'approve'])
    expect(drawn.problems).toEqual([
      '"Updated just now" is set at 10 px; text on a screen is at least 12 px',
    ])
  })

  it('measures how a named element sets its text, in film px', async () => {
    const output = join(await mkdtemp(join(tmpdir(), 'loopreel-screen-')), 'screen-queue.png')

    const drawn = await drawScreen({ name: 'queue', html: queue }, '16:9', 'dark', output)

    // 24 css px on a 1280 px layout placed 1480 px wide; the row paints no colour of its own, so
    // the colour behind the title is the one the page paints.
    expect(drawn.styles.title?.fontSize).toBeCloseTo((24 * 1480) / 1280, 1)
    expect(drawn.styles['first-draft']?.paddingX).toBeCloseTo((12 * 1480) / 1280, 1)
    expect(drawn.styles.title?.background).toMatch(/^rgba?\(/)
    expect(drawn.styles.title?.color).toMatch(/^rgba?\(/)
  })

  it('draws all the rows of a scrolling list, below its fold too, to a still of their own', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'loopreel-screen-'))
    const rows = Array.from(
      { length: 10 },
      (_, i) => `<div style="height:40px" data-name="row-${i}">Pull request ${i}</div>`,
    ).join('')
    const html = `<main style="padding:40px"><div data-name="prs" data-scroll style="height:120px;overflow:hidden">${rows}</div></main>`

    const drawn = await drawScreen(
      { name: 'prs', html },
      '16:9',
      'dark',
      join(dir, 'screen-prs.png'),
    )

    // 400 css px of rows on a 1280 px layout placed 1480 px wide, drawn at twice that.
    expect(drawn.scrolls?.prs?.contentHeight).toBe(Math.round((400 * 1480) / 1280))
    expect(drawn.scrolls?.prs?.file).toBe(join(dir, 'screen-prs--scroll-prs.png'))
    const still = pngSize(await readFile(join(dir, 'screen-prs--scroll-prs.png')))
    expect(still?.height).toBeCloseTo((2 * 400 * 1480) / 1280, -1)
    // A row below the fold is still measured where it sits in the list.
    expect(drawn.elements['row-9']?.y).toBeGreaterThan(drawn.elements.prs?.y ?? 0)
  })

  it('paints the rows of a list that run past the bottom of the screen', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'loopreel-screen-'))
    const rows = Array.from(
      { length: 30 },
      (_, i) =>
        `<div style="height:60px;font-size:28px;border-bottom:2px solid #888" data-name="row-${i}">Pull request ${i}</div>`,
    ).join('')
    // The list sits in a card that clips, low on a screen that is shorter than its rows.
    const html = `<main style="padding:300px 40px 0"><section style="overflow:hidden;border-radius:12px"><div data-name="prs" data-scroll style="height:300px;overflow:hidden">${rows}</div></section></main>`

    const drawn = await drawScreen(
      { name: 'prs', html },
      '16:9',
      'dark',
      join(dir, 'screen-prs.png'),
    )

    // The last 200 px of the still hold the last rows: text and lines, not one flat colour.
    const file = drawn.scrolls?.prs?.file ?? ''
    const { stdout } = await run(
      'ffmpeg',
      ['-v', 'error', '-i', file, '-vf', 'crop=iw:200:0:ih-200,format=gray', '-f', 'rawvideo', '-'],
      { encoding: 'buffer', maxBuffer: 64 << 20 },
    )
    const shades = new Set(stdout)
    expect(shades.size).toBeGreaterThan(8)
  })

  it('flags content that spills out of its box', async () => {
    const output = join(await mkdtemp(join(tmpdir(), 'loopreel-screen-')), 'screen-tall.png')
    const html = '<div data-name="list" style="height: 2000px; font-size: 24px">Long list</div>'

    const drawn = await drawScreen({ name: 'tall', html }, '16:9', 'dark', output)

    expect(drawn.problems[0]).toMatch(/^the content spills out of its 1280 x 640 box/)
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
