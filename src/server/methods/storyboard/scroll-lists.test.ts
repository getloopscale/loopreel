import { describe, expect, it } from 'vitest'

import { sceneSchema, type Scene } from '../../../shared/scene'
import { placeScrolls, unknownScrolls, type ScrollingScreen } from './scroll-lists'

const screen: ScrollingScreen = {
  name: 'prs',
  file: 'screen-prs.png',
  box: { x: 0, y: 0, width: 1000, height: 600 },
  elements: {
    list: { x: 100, y: 200, width: 800, height: 300 },
    'row-2': { x: 100, y: 280, width: 800, height: 40 },
    'row-9': { x: 100, y: 560, width: 800, height: 40 },
  },
  portugueseElements: {
    list: { x: 100, y: 200, width: 800, height: 300 },
    'row-2': { x: 100, y: 280, width: 800, height: 40 },
    'row-9': { x: 100, y: 600, width: 800, height: 40 },
  },
  scrolls: { list: { contentHeight: 440, portugueseContentHeight: 480 } },
}
// The screen placed at its own size.
const sceneTo = (row: string): Scene =>
  sceneSchema.parse({
    primitives: [
      { kind: 'image', asset: 'screen-prs.png', x: 0, y: 0, width: 1000, height: 600, at: 0 },
      { kind: 'scroll', list: 'list', to: row, at: 0.5, duration: 1 },
    ],
  })

describe('placeScrolls', () => {
  it('moves the rows until the row asked for rests near the top of the list', () => {
    const [placed] = placeScrolls([sceneTo('row-2')], [screen], 'en-US')

    // The row sits 80 px into the list and comes to rest 12% of 300 px from its top.
    expect(placed?.primitives[1]).toMatchObject({
      box: { x: 100, y: 200, width: 800, height: 300 },
      file: 'screen-prs--scroll-list.png',
      contentHeight: 440,
      offset: 44,
    })
  })

  it('stops at the last row when the row asked for is near the end', () => {
    const [placed] = placeScrolls([sceneTo('row-9')], [screen], 'en-US')

    expect(placed?.primitives[1]).toMatchObject({ offset: 140 })
  })

  it('scrolls the Portuguese still of the list as the Portuguese screen draws it', () => {
    const [placed] = placeScrolls([sceneTo('row-9')], [screen], 'pt-BR')

    expect(placed?.primitives[1]).toMatchObject({
      file: 'screen-prs--pt-br--scroll-list.png',
      contentHeight: 480,
      offset: 180,
    })
  })
})

describe('unknownScrolls', () => {
  it('names a row no screen of the scene has', () => {
    expect(unknownScrolls(sceneTo('row-40'), [screen])).toEqual(['the row "row-40"'])
  })

  it('names a list that does not scroll', () => {
    const other = sceneSchema.parse({
      primitives: [
        sceneTo('row-2').primitives[0],
        { kind: 'scroll', list: 'menu', to: 'row-2', at: 0, duration: 1 },
      ],
    })

    expect(unknownScrolls(other, [screen])).toEqual(['the list "menu"'])
  })
})
