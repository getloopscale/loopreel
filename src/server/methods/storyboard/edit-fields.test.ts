import { describe, expect, it } from 'vitest'

import { sceneSchema, type FieldStyle, type Scene } from '../../../shared/scene'
import { placeEdits, unknownEditFields } from './edit-fields'
import type { LocalizedScreen } from './follow-elements'

const style: FieldStyle = {
  background: 'rgb(18, 20, 22)',
  color: 'rgb(240, 240, 240)',
  fontFamily: 'sans-serif',
  fontSize: 20,
  fontWeight: 400,
  lineHeight: 28,
  paddingX: 10,
  paddingY: 8,
}
const screen: LocalizedScreen = {
  file: 'screen-draft.png',
  box: { x: 100, y: 100, width: 1000, height: 500 },
  elements: { fixed: { x: 200, y: 300, width: 400, height: 40 } },
  portugueseElements: { fixed: { x: 200, y: 300, width: 500, height: 40 } },
  styles: { fixed: style },
}
// The screen placed twice as large as it was drawn.
const scene: Scene = sceneSchema.parse({
  primitives: [
    { kind: 'image', asset: 'screen-draft.png', x: 0, y: 0, width: 2000, height: 1000, at: 0 },
    { kind: 'edit', field: 'fixed', text: 'Exports keep the column order.', at: 1, duration: 1 },
  ],
})

describe('placeEdits', () => {
  it('places an edit on its field, its type scaled with the screen', () => {
    const [placed] = placeEdits([scene], [screen], 'en-US')

    expect(placed?.primitives[1]).toMatchObject({
      box: { x: 200, y: 400, width: 800, height: 80 },
      style: { fontSize: 40, lineHeight: 56, paddingX: 20, paddingY: 16, color: style.color },
    })
  })

  it('places the Portuguese edit on the field as the Portuguese screen draws it', () => {
    const [placed] = placeEdits([scene], [screen], 'pt-BR')

    expect(placed?.primitives[1]).toMatchObject({ box: { width: 1000 }, style: { fontSize: 40 } })
  })
})

describe('unknownEditFields', () => {
  it('names a field no placed screen has', () => {
    const other = sceneSchema.parse({
      primitives: [scene.primitives[0], { ...scene.primitives[1], field: 'changed' }],
    })

    expect(unknownEditFields(other, [screen])).toEqual(['changed'])
  })
})
