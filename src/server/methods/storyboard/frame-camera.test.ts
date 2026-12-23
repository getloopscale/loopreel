import { describe, expect, it } from 'vitest'
import { cameraAt } from './compose'
import type { Scene } from '../../../shared/scene'
import type { Box } from '../../../shared/screen'
import { aimCamera, FRAME_MARGIN, frameBoxes, unknownFrameNames } from './frame-camera'
import type { LocalizedScreen } from './follow-elements'

const FRAME = { width: 1920, height: 1080 }

/** Where `box` lands on the screen once the camera has settled on `move`. */
function seen(box: Box, move: { zoom: number; x: number; y: number }): Box {
  const { zoom, tx, ty } = cameraAt([{ at: 0, duration: 1, ...move }], 2, FRAME)
  return {
    x: tx + box.x * zoom,
    y: ty + box.y * zoom,
    width: box.width * zoom,
    height: box.height * zoom,
  }
}

const insideMargin = (box: Box) =>
  box.x >= FRAME.width * FRAME_MARGIN.x - 0.5 &&
  box.y >= FRAME.height * FRAME_MARGIN.y - 0.5 &&
  box.x + box.width <= FRAME.width * (1 - FRAME_MARGIN.x) + 0.5 &&
  box.y + box.height <= FRAME.height * (1 - FRAME_MARGIN.y) + 0.5

describe('frameBoxes', () => {
  it('stops short of the shot zoom when the elements would run into the margin', () => {
    const title: Box = { x: 600, y: 400, width: 760, height: 60 }
    const total: Box = { x: 600, y: 660, width: 300, height: 60 }

    const move = frameBoxes([title, total], FRAME, 'detail')

    expect(move.zoom).toBeLessThan(2.5)
    expect(insideMargin(seen(title, move))).toBe(true)
    expect(insideMargin(seen(total, move))).toBe(true)
  })

  it('comes no closer than the shot asks for a small element', () => {
    const button: Box = { x: 900, y: 500, width: 120, height: 40 }

    expect(frameBoxes([button], FRAME, 'medium').zoom).toBe(1.4)
  })

  it('keeps an element near the corner of the scene whole in the frame', () => {
    const badge: Box = { x: 1780, y: 30, width: 120, height: 40 }

    const move = frameBoxes([badge], FRAME, 'detail')
    const box = seen(badge, move)

    expect(box.x + box.width).toBeLessThanOrEqual(FRAME.width)
    expect(box.y).toBeGreaterThanOrEqual(0)
  })

  it('keeps any set of elements inside the margin', () => {
    let seed = 7
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let i = 0; i < 500; i++) {
      const boxes: Box[] = Array.from({ length: 1 + Math.floor(random() * 3) }, () => {
        const width = 20 + random() * 900
        const height = 10 + random() * 400
        return {
          x:
            FRAME.width * FRAME_MARGIN.x +
            random() * (FRAME.width * (1 - 2 * FRAME_MARGIN.x) - width),
          y:
            FRAME.height * FRAME_MARGIN.y +
            random() * (FRAME.height * (1 - 2 * FRAME_MARGIN.y) - height),
          width,
          height,
        }
      })
      const move = frameBoxes(boxes, FRAME, 'detail')
      for (const box of boxes) expect(insideMargin(seen(box, move))).toBe(true)
    }
  })
})

const screen: LocalizedScreen = {
  file: 'screen-changelog.png',
  box: { x: 0, y: 0, width: 1920, height: 1080 },
  elements: { fixed: { x: 800, y: 500, width: 400, height: 50 } },
  portugueseElements: { fixed: { x: 800, y: 500, width: 600, height: 50 } },
}
const scene: Scene = {
  background: 'dark',
  camera: [{ at: 1, duration: 1, zoom: 1, x: 960, y: 540, frame: ['fixed'], shot: 'close' }],
  primitives: [
    {
      kind: 'image',
      asset: 'screen-changelog.png',
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
      radius: 24,
      chrome: 'none',
      from: { zoom: 1, focusX: 0.5, focusY: 0.5 },
      at: 0,
    },
  ],
}

describe('aimCamera', () => {
  it('centres a framed move on where each language draws its element', () => {
    const [english] = aimCamera([scene], [screen], '16:9', 'en-US')
    const [portuguese] = aimCamera([scene], [screen], '16:9', 'pt-BR')

    expect(english?.camera?.[0]?.x).toBe(1000)
    expect(portuguese?.camera?.[0]?.x).toBe(1100)
  })

  it('leaves a move without elements where it was aimed', () => {
    const plain: Scene = { ...scene, camera: [{ at: 1, duration: 1, zoom: 2, x: 100, y: 100 }] }

    expect(aimCamera([plain], [screen], '16:9', 'en-US')).toEqual([plain])
  })
})

describe('unknownFrameNames', () => {
  it('names the elements no screen of the scene has', () => {
    expect(unknownFrameNames({ at: 1, frame: ['fixed', 'publish'] }, scene, [screen])).toEqual([
      'publish',
    ])
  })
})
