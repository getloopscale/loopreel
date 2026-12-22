import { describe, expect, it } from 'vitest'

import { brandSchema } from '../../../shared/brand'
import { sceneSchema, type Scene } from '../../../shared/scene'
import { timelineSchema } from '../../../shared/timeline'
import {
  cameraAt,
  composeFilm,
  escapeHtml,
  SceneCountError,
  UnplacedEditError,
  UnplacedScrollError,
} from './compose'

const timeline = timelineSchema.parse({
  fps: 30,
  duration: 6,
  chapters: [
    { title: 'Ask', start: 0, end: 3, transition: 'cut', mark: 2 },
    { title: 'Answer', start: 3, end: 6, transition: 'circle', mark: 5 },
  ],
  takes: [],
})

const scene = (primitives: unknown[]): Scene => sceneSchema.parse({ primitives })

describe('composeFilm', () => {
  it('refuses a scene count that differs from the chapters', () => {
    expect(() => composeFilm(timeline, [scene([])], '16:9')).toThrow(SceneCountError)
  })

  it("colours the film with the product's accent", () => {
    const brand = brandSchema.parse({ accent: '#F59E0B' })
    const { html } = composeFilm(timeline, [scene([]), scene([])], '16:9', brand)
    expect(html).toContain('--accent: #F59E0B;')
    expect(html).not.toContain('#C4E34F')
  })

  it('draws the stage texture the brand asks for behind every shot', () => {
    const brand = brandSchema.parse({ accent: '#F59E0B', texture: 'waves' })
    const { html } = composeFilm(timeline, [scene([]), scene([])], '16:9', brand)
    expect(html).toMatch(/\.chapter \{[^}]*repeating-radial-gradient/)
  })

  it('keeps a plain stage plain', () => {
    const { html } = composeFilm(timeline, [scene([]), scene([])], '16:9')
    expect(html).not.toContain('gradient')
  })

  it('frames a screen as a browser window, its bar above the box so the elements stay put', () => {
    const shot = scene([
      {
        kind: 'image',
        asset: 'screen-queue.png',
        x: 200,
        y: 200,
        width: 1520,
        height: 760,
        chrome: 'browser',
        title: 'app.acme.io/queue',
        at: 0,
      },
    ])
    const { html } = composeFilm(timeline, [shot, scene([])], '16:9')
    expect(html).toContain(
      'class="prim image window browser" id="c0p0" style="left:200px;top:160px;width:1520px;height:800px',
    )
    expect(html).toContain('>app.acme.io/queue<')
    expect(html).toContain('class="screen" style="height:760px')
  })

  it('escapes the title a bot wrote on a window', () => {
    const shot = scene([
      {
        kind: 'image',
        asset: 'screen-queue.png',
        x: 200,
        y: 200,
        width: 800,
        height: 400,
        chrome: 'app',
        title: '<b>x</b>',
        at: 0,
      },
    ])
    const { html } = composeFilm(timeline, [shot, scene([])], '16:9')
    expect(html).not.toContain('<b>x</b>')
  })

  it('leaves a screen with no chrome as a plain image', () => {
    const shot = scene([
      { kind: 'image', asset: 'screen-queue.png', x: 200, y: 200, width: 800, height: 400, at: 0 },
    ])
    const { html } = composeFilm(timeline, [shot, scene([])], '16:9')
    expect(html).toContain(
      'class="prim image" id="c0p0" style="left:200px;top:200px;width:800px;height:400px',
    )
  })

  it('keeps the outgoing chapter on screen until the incoming transition ends', () => {
    const { html } = composeFilm(timeline, [scene([]), scene([])], '16:9')
    expect(html).toContain('id="c0" data-start="0" data-duration="3.24"')
    expect(html).toContain('id="c1" data-start="2.76" data-duration="3.24"')
  })

  it('opens the circle over the 0.48 s around the chapter start', () => {
    const { tracks } = composeFilm(timeline, [scene([]), scene([])], '16:9')
    const circle = tracks.find((track) => track.target === 'c1')
    expect(circle?.start).toBeCloseTo(2.76, 6)
    expect(circle?.duration).toBeCloseTo(0.48, 6)
    expect(circle?.keyframes[0].clipPath).toBe('circle(0px at 960px 540px)')
    expect(circle?.keyframes.at(-1)?.clipPath).toBe('circle(1111.454px at 960px 540px)')
  })

  it('reveals a line one word every 67 ms from the chapter clock', () => {
    const { tracks } = composeFilm(
      timeline,
      [
        scene([]),
        scene([{ kind: 'words', text: 'Essa é a Lia.', x: 960, y: 500, size: 120, at: 0.5 }]),
      ],
      '16:9',
    )
    const words = tracks.filter((track) => /^c1p0w\d$/.test(track.target))
    expect(words.map((track) => track.start)).toEqual(
      [3.5, 3.567, 3.634, 3.701].map((t) => expect.closeTo(t, 6)),
    )
  })

  it('types an edit into its field in the colours the screen measured', () => {
    const edit = {
      kind: 'edit',
      field: 'fixed',
      text: 'Exports keep the column order.',
      at: 0.5,
      selectFor: 0.6,
      duration: 1.2,
      box: { x: 300, y: 400, width: 800, height: 60 },
      style: {
        background: 'rgb(18, 20, 22)',
        color: 'rgb(240, 240, 240)',
        fontFamily: '"Hanken Grotesk", sans-serif',
        fontSize: 28,
        fontWeight: 400,
        lineHeight: 36,
        paddingX: 14,
        paddingY: 12,
      },
    }

    const { html, texts } = composeFilm(timeline, [scene([edit]), scene([])], '16:9')

    expect(html).toContain('background:rgb(18, 20, 22)')
    expect(html).toContain('color:rgb(240, 240, 240)')
    expect(texts[0]).toMatchObject({
      text: 'Exports keep the column order.',
      start: 1.1,
      duration: 1.2,
    })
  })

  it('scrolls the rows of a list up by its offset, inside the list', () => {
    const scroll = {
      kind: 'scroll',
      list: 'prs',
      to: 'row-9',
      at: 0.5,
      duration: 1,
      box: { x: 100, y: 200, width: 800, height: 300 },
      file: 'screen-prs--scroll-prs.png',
      contentHeight: 440,
      offset: 140,
    }

    const { html, tracks } = composeFilm(timeline, [scene([scroll]), scene([])], '16:9')

    expect(html).toContain('src="assets/screen-prs--scroll-prs.png"')
    const rows = tracks.find((track) => track.target === 'c0p0i')
    expect(rows).toMatchObject({ start: 0.5, duration: 1 })
    expect(rows?.keyframes.at(-1)?.transform).toBe('translateY(-140px)')
  })

  it('refuses a scroll no screen placed', () => {
    const scroll = { kind: 'scroll', list: 'prs', to: 'row-9', at: 0, duration: 1 }

    expect(() => composeFilm(timeline, [scene([scroll]), scene([])], '16:9')).toThrow(
      UnplacedScrollError,
    )
  })

  it('refuses an edit no screen placed', () => {
    const edit = { kind: 'edit', field: 'fixed', text: 'New line', at: 0, duration: 1 }

    expect(() => composeFilm(timeline, [scene([edit]), scene([])], '16:9')).toThrow(
      UnplacedEditError,
    )
  })

  it('writes a typed line as text, not as markup', () => {
    const { html, texts } = composeFilm(
      timeline,
      [
        scene([
          {
            kind: 'typing',
            text: '<img src=x onerror=alert(1)>',
            x: 0,
            y: 0,
            size: 40,
            at: 0,
            duration: 1,
          },
        ]),
        scene([]),
      ],
      '16:9',
    )
    expect(texts[0].text).toBe('<img src=x onerror=alert(1)>')
    expect(html).not.toContain('<img src=x')
  })

  it('sets a title card in the serif the page loads', () => {
    const { html } = composeFilm(
      timeline,
      [
        scene([
          { kind: 'words', text: 'You decide.', x: 0, y: 0, size: 120, font: 'serif', at: 0 },
        ]),
        scene([]),
      ],
      '16:9',
    )

    expect(html).toContain("font-family:'Source Serif 4', serif")
    expect(html).toContain("url('fonts/SourceSerif4-Variable.woff2')")
  })

  it('escapes a line a bot wrote before it reaches the page', () => {
    const { html } = composeFilm(
      timeline,
      [
        scene([{ kind: 'label', text: 'Total </script><b>9k</b>', x: 0, y: 0, size: 40, at: 0 }]),
        scene([]),
      ],
      '16:9',
    )
    expect(html).toContain('Total &#60;/script&#62;&#60;b&#62;9k&#60;/b&#62;')
    // The spec cannot close its own script element either.
    expect(html.match(/<\/script>/g)).toHaveLength(2)
  })

  it('carries no script but its own runtime', () => {
    const { html } = composeFilm(timeline, [scene([]), scene([])], '16:9')
    expect(html.match(/<script/g)).toHaveLength(2)
    expect(html).not.toMatch(/gsap/i)
  })

  it('fades a primitive out when it leaves', () => {
    const { tracks } = composeFilm(
      timeline,
      [
        scene([
          { kind: 'label', text: 'Criando sua agente…', x: 0, y: 0, size: 60, at: 0, leave: 1.2 },
        ]),
        scene([]),
      ],
      '16:9',
    )
    const leave = tracks.find((track) => track.target === 'c0p0l')
    expect(leave).toMatchObject({ start: 1.2, duration: 0.3 })
    expect(leave?.keyframes.at(-1)?.opacity).toBe(0)
  })
})

describe('composeFilm screen swaps', () => {
  const still = (asset: string, at: number, leave?: number) => ({
    kind: 'image',
    asset,
    x: 320,
    y: 340,
    width: 1280,
    height: 640,
    at,
    ...(leave === undefined ? {} : { leave }),
  })

  it('swaps one screen state for the next at once, where they share a box', () => {
    const { tracks } = composeFilm(
      timeline,
      [scene([still('screen-list.png', 0, 1.2), still('screen-open.png', 1.2)]), scene([])],
      '16:9',
    )

    const leave = tracks.find((track) => track.target === 'c0p0l')
    expect(leave?.duration).toBeLessThanOrEqual(1 / 30)
    // The incoming state does not rise: it is there, in place, on the frame the old one goes.
    const swap = tracks.find((track) => track.target === 'c0p1')
    expect(swap).toMatchObject({ start: 1.2 })
    expect(swap?.duration).toBeLessThanOrEqual(1 / 30)
    expect(swap?.keyframes.some((k) => 'transform' in k)).toBe(false)
  })

  it('takes an edit off the screen on the frame its screen swaps to the next state', () => {
    const edit = {
      kind: 'edit',
      field: 'fixed',
      text: 'Exports keep the column order.',
      at: 0.2,
      duration: 0.6,
      box: { x: 400, y: 600, width: 600, height: 60 },
      style: {
        background: 'rgb(18, 20, 22)',
        color: 'rgb(240, 240, 240)',
        fontFamily: 'sans-serif',
        fontSize: 28,
        fontWeight: 400,
        lineHeight: 36,
        paddingX: 12,
        paddingY: 10,
      },
    }
    const { tracks } = composeFilm(
      timeline,
      [scene([still('screen-draft.png', 0, 1.2), edit, still('screen-after.png', 1.2)]), scene([])],
      '16:9',
    )

    const leave = tracks.find((track) => track.target === 'c0p1l')
    expect(leave).toMatchObject({ start: 1.2 })
    expect(leave?.duration).toBeLessThanOrEqual(1 / 30)
  })

  it('still lets a screen that comes in on its own rise into place', () => {
    const { tracks } = composeFilm(
      timeline,
      [scene([still('screen-list.png', 0.5)]), scene([])],
      '16:9',
    )

    expect(tracks.find((track) => track.target === 'c0p0')?.keyframes[0]).toMatchObject({
      opacity: 0,
    })
  })
})

describe('sceneSchema', () => {
  it('refuses an asset that is a path', () => {
    const result = sceneSchema.safeParse({
      primitives: [
        {
          kind: 'image',
          asset: '../../../etc/passwd.png',
          x: 0,
          y: 0,
          width: 10,
          height: 10,
          at: 0,
        },
      ],
    })
    expect(result.success).toBe(false)
  })
})

describe('escapeHtml', () => {
  it('escapes every character that can open markup or an attribute', () => {
    expect(escapeHtml(`<a href="x" title='y'>&`)).toBe(
      '&#60;a href=&#34;x&#34; title=&#39;y&#39;&#62;&#38;',
    )
  })
})

describe('cameraAt', () => {
  const frame = { width: 1920, height: 1080 }
  const into = [{ at: 1, duration: 1, zoom: 2, x: 960, y: 540 }]

  it('keeps a point fixed when both ends of a zoom put it on the same pixel', () => {
    const move = [{ at: 0, duration: 1, zoom: 2, x: 720, y: 540 }]
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const { zoom, tx } = cameraAt(move, t, frame)
      expect(480 * zoom + tx).toBeCloseTo(480, 1)
    }
  })

  it('covers equal zoom ratios on either side of the midpoint', () => {
    expect(cameraAt(into, 1.5, frame).zoom).toBeCloseTo(Math.sqrt(2), 5)
  })

  it('stays wide until the first move', () => {
    expect(cameraAt(into, 0.5, frame)).toEqual({ zoom: 1, tx: 0, ty: 0 })
  })

  it('ends a move centred on its point, at its zoom', () => {
    expect(cameraAt(into, 3, frame)).toEqual({ zoom: 2, tx: -960, ty: -540 })
  })

  it('never shows past the edge of the scene', () => {
    expect(cameraAt([{ at: 0, duration: 1, zoom: 2, x: 0, y: 1080 }], 2, frame)).toEqual({
      zoom: 2,
      tx: 0,
      ty: -1080,
    })
  })

  it('goes from one framing to the next, not back through wide', () => {
    const moves = [...into, { at: 3, duration: 1, zoom: 1.5, x: 1400, y: 540 }]

    expect(cameraAt(moves, 3.001, frame).zoom).toBeCloseTo(2, 3)
  })
})
