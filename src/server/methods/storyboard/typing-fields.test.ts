import { describe, expect, it } from 'vitest'

import type { Primitive } from '../../../shared/scene'
import { typingOffField, type PlacedScreen } from './typing-fields'

// A screen built for the safe area, with a field and a button, placed as built.
const brief: PlacedScreen = {
  asset: 'screen-brief.png',
  box: { x: 120, y: 120, width: 1680, height: 840 },
  elements: {
    audience: { x: 400, y: 300, width: 900, height: 60 },
    approve: { x: 400, y: 800, width: 200, height: 64 },
  },
}
const image = (over: Partial<Extract<Primitive, { kind: 'image' }>> = {}): Primitive => ({
  kind: 'image',
  asset: 'screen-brief.png',
  x: 120,
  y: 120,
  width: 1680,
  height: 840,
  radius: 24,
  chrome: 'none',
  from: { zoom: 1, focusX: 0.5, focusY: 0.5 },
  at: 0,
  ...over,
})
const typing = (
  x: number,
  y: number,
  size: number,
  over: { at?: number; leave?: number } = {},
): Primitive => ({
  kind: 'typing',
  text: 'Owners of small agencies',
  x,
  y,
  size,
  font: 'sans',
  weight: 400,
  color: 'ink',
  align: 'start',
  at: 0.5,
  duration: 1.2,
  ...over,
})

describe('typingOffField', () => {
  it('passes a line typed inside its field at the field size', () => {
    expect(typingOffField([image(), typing(420, 312, 36)], [brief])).toEqual([])
  })

  it('names a line typed on the border between fields', () => {
    expect(typingOffField([image(), typing(420, 350, 36)], [brief])).toEqual([
      {
        primitive: 1,
        problem:
          'typing "Owners of small agencies" sits over screen-brief.png but inside none of its named elements; put it inside the field it fills, such as "audience" at x 400, y 300, 900 x 60, set no taller than the field',
      },
    ])
  })

  it('names a line taller than the field it is typed into', () => {
    expect(typingOffField([image(), typing(420, 304, 64)], [brief])).toEqual([
      {
        primitive: 1,
        problem:
          'typing "Owners of small agencies" is set at 64 px in "audience", which is 60 px tall; set it no taller than the field',
      },
    ])
  })

  it('finds the field where the camera framing of the image moved it', () => {
    // Zoom 2 on the field's centre: the field now spans the middle of the box at twice the size.
    const zoomed = image({
      from: { zoom: 2, focusX: (850 - 120) / 1680, focusY: (330 - 120) / 840 },
    })

    expect(typingOffField([zoomed, typing(60, 300, 72)], [brief])).toEqual([])
  })

  it('names a text still on screen when another screen comes in over it', () => {
    const next = image({ asset: 'screen-approved.png', at: 3 })
    const approved: PlacedScreen = { ...brief, asset: 'screen-approved.png' }

    expect(typingOffField([image(), typing(420, 312, 36), next], [brief, approved])).toEqual([
      {
        primitive: 1,
        problem:
          'typing "Owners of small agencies" is still on screen when screen-approved.png comes in over it at 3.00 s; give it a leave at 3.00 s or before',
      },
    ])
  })
})
