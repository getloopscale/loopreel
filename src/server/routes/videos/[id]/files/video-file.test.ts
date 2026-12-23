import { describe, expect, it } from 'vitest'

import { VIDEO_FILE } from './[...path]'

describe('the names of the files a video serves', () => {
  it.each([
    'film-en-US.mp4',
    'review-pt-BR-3.jpg',
    'film-pt-BR/still-2.jpg',
    'carousel-en-US.pdf',
    'carousel-pt-BR/slide-9.png',
  ])('serves %s', (name) => {
    expect(VIDEO_FILE.test(name)).toBe(true)
  })

  it.each(['../state.json', 'authored/index.html', 'carousel-fr-FR/slide-1.png', 'notes.md'])(
    'refuses %s',
    (name) => {
      expect(VIDEO_FILE.test(name)).toBe(false)
    },
  )
})
