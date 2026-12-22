// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('loopzero/client', () => ({ Link: () => null, Metadata: () => null }))
vi.mock('../../lib/videos-api', () => ({
  videosApi: {
    status: async () => ({ status: 'waiting', gate: 'approve-film', round: 1, ownerOnly: false }),
    material: async () => ({
      request: { productName: 'Queue', kind: 'demo', autopilot: true },
      problems: ['en-US: black picture'],
      decisions: [],
      narrations: [],
      films: ['pt-BR', 'en-US'].map((language) => ({
        language,
        seconds: 6,
        url: language + '.mp4',
        frames: [{ chapter: 0, at: 5, url: 'review.jpg', times: [0.5, 2, 3.25, 5] }],
      })),
    }),
  },
}))

import VideoPage from './page'

afterEach(cleanup)

it('lets the owner inspect the exact sample in the affected language', async () => {
  const { container } = render(<VideoPage />, { wrapper: MemoryRouter })
  expect(await screen.findByText(/needs your review/i)).toBeTruthy()
  const players = container.querySelectorAll('video')
  fireEvent.click(screen.getByText('Review frames in English'))
  fireEvent.click(screen.getByRole('button', { name: 'English, chapter 1, 3.25 s' }))
  expect(players[1].currentTime).toBe(3.25)
  expect(players[0].currentTime).toBe(0)
})
