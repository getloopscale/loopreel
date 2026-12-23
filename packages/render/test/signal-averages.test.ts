import { describe, expect, it } from 'vitest'

import { signalAverages } from '../src/authored'

describe('the mean values ffmpeg prints for each frame', () => {
  it('reads a value ffmpeg writes in exponent form as the small number it is', () => {
    const log = [
      'frame:91   pts:91000   pts_time:1.51667',
      'lavfi.signalstats.YAVG=1.73611e-05',
      'frame:92   pts:92000   pts_time:1.53333',
      'lavfi.signalstats.YAVG=0.216389',
      'frame:93   pts:93000   pts_time:1.55',
      'lavfi.signalstats.YAVG=0',
    ].join('\n')

    expect(signalAverages(log)).toEqual([0.0000173611, 0.216389, 0])
  })
})
