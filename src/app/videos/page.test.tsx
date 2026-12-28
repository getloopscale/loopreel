// @vitest-environment jsdom
import { type ReactNode } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('loopzero/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('loopzero/client')>()),
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
  Metadata: () => null,
}))

const { order } = vi.hoisted(() => ({
  order: vi.fn(async (_body: unknown) => '8f0c1f8e-58a3-4f63-9d1e-2c7f6f6f7c11'),
}))
vi.mock('../lib/videos-api', () => ({
  videosApi: { list: async () => [], order },
}))

import VideosPage from './page'

// jsdom lays nothing out, and the checkbox measures itself.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)

afterEach(() => {
  cleanup()
  order.mockClear()
})

function fill() {
  fireEvent.change(screen.getByLabelText('Product'), { target: { value: 'Acme Queue' } })
  fireEvent.change(screen.getByLabelText('What the video is about'), {
    target: { value: 'Launch the approval queue.' },
  })
}

describe('the order form', () => {
  it('orders a film told in words on screen, in the format chosen', async () => {
    render(<VideosPage />, { wrapper: MemoryRouter })
    fill()
    fireEvent.change(screen.getByLabelText('Story told by'), { target: { value: 'none' } })
    fireEvent.change(screen.getByLabelText('Format'), { target: { value: 'vertical' } })

    fireEvent.click(screen.getByRole('button', { name: /order/i }))

    await waitFor(() => expect(order).toHaveBeenCalledOnce())
    expect(order).toHaveBeenCalledWith(
      expect.objectContaining({ narration: 'none', format: 'vertical', kind: 'launch' }),
    )
  })

  it('turns to the vertical format when a short is chosen', () => {
    render(<VideosPage />, { wrapper: MemoryRouter })

    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'short' } })

    expect(screen.getByLabelText<HTMLSelectElement>('Format').value).toBe('vertical')
  })

  it('orders a film made by the film author, in words on screen and landscape', async () => {
    render(<VideosPage />, { wrapper: MemoryRouter })
    fill()

    fireEvent.change(screen.getByLabelText('Made by'), { target: { value: 'author' } })
    fireEvent.click(screen.getByRole('button', { name: /order/i }))

    await waitFor(() => expect(order).toHaveBeenCalledOnce())
    expect(order).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'author', narration: 'none', format: 'landscape' }),
    )
  })

  it('locks the story and the format while the film author makes the film', () => {
    render(<VideosPage />, { wrapper: MemoryRouter })

    fireEvent.change(screen.getByLabelText('Made by'), { target: { value: 'author' } })

    expect(screen.getByLabelText<HTMLSelectElement>('Story told by').disabled).toBe(true)
    expect(screen.getByLabelText<HTMLSelectElement>('Format').disabled).toBe(true)
  })

  it('asks to review every gate when the box is checked', async () => {
    render(<VideosPage />, { wrapper: MemoryRouter })
    fill()

    fireEvent.click(screen.getByRole('checkbox', { name: /review every gate/ }))
    fireEvent.click(screen.getByRole('button', { name: /order/i }))

    await waitFor(() => expect(order).toHaveBeenCalledOnce())
    expect(order).toHaveBeenCalledWith(expect.objectContaining({ autopilot: false }))
  })
})
