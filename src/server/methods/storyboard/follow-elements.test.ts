import { describe, expect, it } from 'vitest'

import type { Scene } from '../../../shared/scene'
import { followElements, type LocalizedScreen } from './follow-elements'

// A screen placed at its box, where the phrase a shot edits sits further right and wider in
// Portuguese than in English.
const screen: LocalizedScreen = {
  file: 'screen-notes.png',
  box: { x: 120, y: 120, width: 1680, height: 840 },
  elements: { phrase: { x: 400, y: 500, width: 200, height: 40 } },
  portugueseElements: { phrase: { x: 460, y: 520, width: 300, height: 40 } },
}

const image = {
  kind: 'image' as const,
  asset: 'screen-notes.png',
  x: 120,
  y: 120,
  width: 1680,
  height: 840,
  radius: 24,
  chrome: 'none' as const,
  from: { zoom: 1, focusX: 0.5, focusY: 0.5 },
  at: 0,
}

const sceneWith = (primitives: Scene['primitives'], camera?: Scene['camera']): Scene => ({
  background: 'dark',
  primitives: [image, ...primitives],
  ...(camera ? { camera } : {}),
})

describe('followElements', () => {
  it('aims the cursor at the same spot of the element in the Portuguese screen', () => {
    const [scene] = followElements(
      [
        sceneWith([
          {
            kind: 'cursor',
            from: { x: 1500, y: 900 },
            to: { x: 500, y: 520 },
            at: 1,
            duration: 1,
          },
        ]),
      ],
      [screen],
    )

    expect(scene?.primitives[1]).toMatchObject({
      from: { x: 1500, y: 900 },
      to: { x: 610, y: 540 },
    })
  })

  it('stretches an underline to the width of the Portuguese element', () => {
    const [scene] = followElements(
      [sceneWith([{ kind: 'pencil', x: 400, y: 540, width: 200, color: 'accent', at: 1 }])],
      [screen],
    )

    expect(scene?.primitives[1]).toMatchObject({ x: 460, y: 560, width: 300 })
  })

  it('moves typed text and the camera with the element they sit on', () => {
    const [scene] = followElements(
      [
        sceneWith(
          [
            {
              kind: 'typing',
              text: 'do seu espaço de trabalho',
              x: 410,
              y: 530,
              size: 24,
              font: 'sans',
              weight: 400,
              color: 'ink',
              align: 'start',
              at: 1,
              duration: 1,
            },
          ],
          [{ at: 0.5, duration: 1, zoom: 2, x: 500, y: 520 }],
        ),
      ],
      [screen],
    )

    expect(scene?.primitives[1]).toMatchObject({ x: 475, y: 550 })
    expect(scene?.camera?.[0]).toMatchObject({ x: 610, y: 540 })
  })

  it('keeps a camera aimed just past the end of a text that grows in Portuguese where it is', () => {
    // The phrase ends at 600 in English and at 760 in Portuguese; the shot is centred past it.
    const [scene] = followElements(
      [sceneWith([], [{ at: 0, duration: 0.3, zoom: 1.4, x: 610, y: 520 }])],
      [screen],
    )

    expect(scene?.camera?.[0]).toMatchObject({ x: 610, y: 520 })
  })

  it('moves a camera centred on an element by as much as the element moves, not along its text', () => {
    // A centre at the start of the phrase moves with its middle, 110 px right and 20 px down.
    const [scene] = followElements(
      [sceneWith([], [{ at: 0, duration: 0.3, zoom: 2, x: 410, y: 520 }])],
      [screen],
    )

    expect(scene?.camera?.[0]).toMatchObject({ x: 520, y: 540 })
  })

  it('leaves a point that sits on no named element where it is', () => {
    const cursor = {
      kind: 'cursor' as const,
      from: { x: 1500, y: 900 },
      to: { x: 1400, y: 300 },
      at: 1,
      duration: 1,
    }

    const [scene] = followElements([sceneWith([cursor])], [screen])

    expect(scene?.primitives[1]).toEqual(cursor)
  })

  it('aims at the smallest element under a point when elements nest', () => {
    const nested: LocalizedScreen = {
      ...screen,
      elements: { ...screen.elements, panel: { x: 300, y: 400, width: 800, height: 400 } },
      portugueseElements: {
        ...screen.portugueseElements,
        panel: { x: 300, y: 400, width: 800, height: 400 },
      },
    }

    const [scene] = followElements(
      [sceneWith([{ kind: 'check', x: 500, y: 520, size: 42, at: 1 }])],
      [nested],
    )

    expect(scene?.primitives[1]).toMatchObject({ x: 610, y: 540 })
  })

  it('leaves a scene that shows no screen as it is', () => {
    const scene: Scene = {
      background: 'dark',
      primitives: [{ kind: 'check', x: 500, y: 520, size: 42, at: 1 }],
    }

    expect(followElements([scene], [screen])).toEqual([scene])
  })

  it('widens the room a typed line has to the width of the Portuguese element', () => {
    const [scene] = followElements(
      [
        sceneWith([
          {
            kind: 'typing',
            text: 'do seu espaço de trabalho',
            x: 400,
            y: 530,
            size: 24,
            font: 'sans',
            weight: 400,
            color: 'ink',
            align: 'start',
            maxWidth: 200,
            at: 1,
            duration: 1,
          },
        ]),
      ],
      [screen],
    )

    expect(scene?.primitives[1]).toMatchObject({ maxWidth: 300 })
  })
})
