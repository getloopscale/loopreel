import { describe, expect, it } from 'vitest'

import { layoutProblems, showsProduct, type Placed } from './layout'

const text = (id: string, x: number, y: number, width: number, height: number): Placed => ({
  id,
  kind: 'text',
  x,
  y,
  width,
  height,
  text: id,
})
const panel = (x: number, y: number, width: number, height: number): Placed => ({
  id: 'panel',
  kind: 'panel',
  x,
  y,
  width,
  height,
})

const image = (x: number, y: number, width: number, height: number): Placed => ({
  id: 'screen',
  kind: 'image',
  x,
  y,
  width,
  height,
})

describe('layoutProblems', () => {
  it('passes a screen that fills the safe area with readable text on it', () => {
    const placed = [panel(120, 160, 1680, 760), text('Rename 3 files', 200, 240, 600, 70)]

    expect(layoutProblems(placed, '16:9')).toEqual([])
  })

  it('passes a shot of words set large', () => {
    expect(layoutProblems([text('It drafts. You decide.', 120, 470, 1100, 140)], '16:9')).toEqual(
      [],
    )
  })

  it('flags words set large over a screen of the product', () => {
    const placed = [
      image(220, 189, 1480, 740),
      text('Only exceptions reach your review queue', 560, 200, 1100, 90),
    ]

    expect(layoutProblems(placed, '16:9')).toEqual([
      '"Only exceptions reach your review queue" covers the screen; set words this large on the stage, above or beside the window, never over what the screen shows',
    ])
  })

  it('passes a label or a typed value set small on a screen', () => {
    const placed = [image(220, 189, 1480, 740), text('Harbor Hotel', 400, 400, 220, 30)]

    expect(layoutProblems(placed, '16:9')).toEqual([])
  })

  it('passes words set large on the stage above the window', () => {
    const placed = [image(220, 260, 1480, 700), text('Only exceptions', 560, 130, 800, 90)]

    expect(layoutProblems(placed, '16:9')).toEqual([])
  })

  it('flags two texts on top of each other', () => {
    const placed = [
      panel(120, 160, 1680, 760),
      text('Approve', 300, 400, 300, 60),
      text('Send back', 350, 410, 300, 60),
    ]

    expect(layoutProblems(placed, '16:9')).toEqual([
      '"Approve" and "Send back" overlap; give each its own place',
    ])
  })

  it('flags a text past the margin', () => {
    const placed = [panel(120, 160, 1680, 760), text('A very long label', 1500, 300, 400, 60)]

    expect(layoutProblems(placed, '16:9')).toEqual([
      '"A very long label" reaches 100 px past the 120 px margin; move it in or shorten it',
    ])
  })

  it('flags a screen too small to read, however wide its box', () => {
    expect(layoutProblems([panel(400, 400, 900, 200)], '16:9')).toEqual([
      'the screen fills 54% of the safe width and 24% of its height; make it fill at least 75% of the width or 65% of the height, with the content on it larger',
    ])
  })

  it('flags a small line alone in an empty frame', () => {
    expect(layoutProblems([text('Meet LoopReel', 120, 500, 420, 70)], '16:9')).toEqual([
      'the words span 25% of the safe width in an otherwise empty frame; set the line larger (120 px or more) or show the product',
    ])
  })
})

describe('layoutProblems with the camera in', () => {
  it('flags a text the frame cuts', () => {
    const label = {
      ...text('Creative director', 120, 300, 400, 60),
      view: { x: -60, y: 600, width: 800, height: 120 },
    }

    expect(layoutProblems([panel(120, 160, 1680, 760), label], '16:9')).toEqual([
      'the camera cuts "Creative director" at the frame edge; frame it whole or keep it out',
    ])
  })

  it('flags a screen cut on one side with room on the other, and passes one that fills the frame', () => {
    const lopsided = {
      ...panel(120, 160, 1680, 760),
      view: { x: -300, y: -200, width: 2000, height: 1000 },
    }
    const filling = {
      ...panel(120, 160, 1680, 760),
      view: { x: -300, y: -200, width: 2600, height: 1500 },
    }

    expect(layoutProblems([lopsided], '16:9')).toEqual([
      'the camera cuts the screen at the left and top edge and leaves room on the other side; centre the move on what matters or zoom less',
    ])
    expect(layoutProblems([filling], '16:9')).toEqual([])
  })
})

describe('showsProduct', () => {
  it('counts a screen at least half the safe width as the product, and words alone as not', () => {
    const screen = { ...image(120, 160, 900, 600), product: true }
    expect(showsProduct([screen], '16:9')).toBe(true)
    expect(showsProduct([{ ...screen, x: -500 }], '16:9')).toBe(false)
    expect(showsProduct([panel(120, 160, 900, 600)], '16:9')).toBe(false)
    expect(showsProduct([image(120, 160, 900, 600)], '16:9')).toBe(false)
    expect(showsProduct([text('Meet LoopReel', 120, 500, 1100, 140)], '16:9')).toBe(false)
  })
})

describe('layoutProblems for an edited field', () => {
  it('names an edit whose text runs past its field', () => {
    const edit = {
      id: 'c0p2',
      kind: 'mark' as const,
      x: 400,
      y: 600,
      width: 500,
      height: 56,
      text: 'CSV exports now include only rows with the selected status.',
      overflows: true,
    }

    expect(layoutProblems([edit], '16:9')).toContain(
      '"CSV exports now include only rows with t" runs past the field it is typed into; shorten it or edit a field with room for it',
    )
  })
})
