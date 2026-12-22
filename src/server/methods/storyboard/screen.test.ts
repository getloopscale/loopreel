import { describe, expect, it } from 'vitest'

import { DESIGN_FRAME, type Ratio } from '../../../shared/scene'
import { chromeBarOf } from './compose'
import { screenBoxOf, screenLayoutOf } from './screen'

const RATIOS: Ratio[] = ['16:9', '9:16', '1:1']

describe('screenBoxOf', () => {
  it.each(RATIOS)(
    'leaves room in a %s frame for the bar of the window above the screen',
    (ratio) => {
      const box = screenBoxOf(ratio)
      const frame = DESIGN_FRAME[ratio]
      expect(box.y - chromeBarOf(box.width)).toBeGreaterThan(0)
      expect(box.x).toBeGreaterThan(0)
      expect(box.x + box.width).toBeLessThan(frame.width)
      expect(box.y + box.height).toBeLessThan(frame.height)
    },
  )

  it.each(RATIOS)('centres the window in a %s frame', (ratio) => {
    const box = screenBoxOf(ratio)
    const frame = DESIGN_FRAME[ratio]
    const top = box.y - chromeBarOf(box.width)
    expect(Math.abs(top - (frame.height - (box.y + box.height)))).toBeLessThanOrEqual(2)
    expect(Math.abs(box.x - (frame.width - (box.x + box.width)))).toBeLessThanOrEqual(2)
  })

  it.each(RATIOS)(
    'keeps the shape of the %s layout, so a screen is drawn without stretching',
    (ratio) => {
      const box = screenBoxOf(ratio)
      const layout = screenLayoutOf(ratio)
      expect(box.width / box.height).toBeCloseTo(layout.width / layout.height, 2)
    },
  )

  it('lays a vertical film out as a phone app, a wide one as a desktop app', () => {
    expect(screenLayoutOf('9:16').width).toBe(390)
    expect(screenLayoutOf('16:9').width).toBe(1280)
  })
})
