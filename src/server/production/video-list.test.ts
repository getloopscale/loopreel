import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { VideoRequest } from '../../shared/video'
import { listVideos, recordOrder } from './video-list'

const request = (videoId: string, productName: string): VideoRequest => ({
  videoId,
  kind: 'launch',
  productName,
  brief: 'Launch the approval queue.',
  autopilot: true,
})

const first = '0b6c1f5e-8a1d-4c3e-9f3a-2d7b9e1c4a55'
const second = '1c7d2a6f-9b2e-4d4f-8a4b-3e8c0f2d5b66'

// A workflow where `second` waits at the brief and `first` has no run yet.
const workflow = {
  listRuns: async () => [
    {
      runId: second,
      status: 'suspended' as const,
      currentStepId: 'approve-brief-r1',
      updatedAt: 0,
    },
  ],
  history: async () => [],
}

describe('listVideos', () => {
  it('lists every ordered video with its state, the latest order first', async () => {
    const root = await mkdtemp(join(tmpdir(), 'loopreel-list-'))
    await recordOrder(request(first, 'Acme'), new Date('2026-12-18T10:00:00Z'), root)
    await recordOrder(request(second, 'Beta'), new Date('2026-12-18T11:00:00Z'), root)

    const videos = await listVideos(workflow, root)

    expect(videos.map((v) => [v.productName, v.state.status])).toEqual([
      ['Beta', 'waiting'],
      ['Acme', 'not_started'],
    ])
    expect(videos[0]?.orderedAt).toBe('2026-12-18T11:00:00.000Z')
  })

  it('skips a folder with no recorded order', async () => {
    const root = await mkdtemp(join(tmpdir(), 'loopreel-list-'))
    await mkdir(join(root, first))

    expect(await listVideos(workflow, root)).toEqual([])
  })

  it('lists nothing before the first video', async () => {
    expect(
      await listVideos(workflow, join(tmpdir(), 'loopreel-none', crypto.randomUUID())),
    ).toEqual([])
  })
})
