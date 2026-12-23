import { createResultCapture } from 'loopzero-agents'
import { describe, expect, it } from 'vitest'

import {
  carouselPiece,
  FILM_PIECE,
  roundSchema,
  soundNoteProblems,
  unsubmittedRound,
} from './author/film-author'

const submitRound = () =>
  createResultCapture(roundSchema, { name: 'submit_round', stopOnSubmit: true }).tool

describe('the end of a round of film work', () => {
  it('goes back to the author when it continues without saying what comes next', async () => {
    await expect(submitRound().handler({ status: 'continue' })).rejects.toThrow(/next/)
  })

  it('goes back to the author when it is done without the finished film', async () => {
    await expect(submitRound().handler({ status: 'done', next: 'x' })).rejects.toThrow(
      /title, beats, music and open/,
    )
  })

  it('is accepted when it continues with its notes', async () => {
    await expect(
      submitRound().handler({ status: 'continue', next: 'look at 20 to 24 s' }),
    ).resolves.toBe('ok')
  })
})

describe('the note for a round that was not submitted', () => {
  it('keeps what the author was about to do', () => {
    expect(unsubmittedRound(4, 'Now I fix the title at 12 s.')).toMatch(
      /## Round 4[\s\S]*Your last words in it were: Now I fix the title at 12 s\./,
    )
  })

  it('says only that the round ended when the author said nothing', () => {
    expect(unsubmittedRound(2, '')).not.toMatch(/last words/)
  })
})

describe('the finished film the author submits', () => {
  const beat = (start: number, end: number) => ({ start, end, text: `beat from ${start} s` })
  const film = {
    status: 'done',
    title: 'Pagewatch: nobody starts the shift blind',
    beats: [beat(0, 5), beat(5, 20), beat(20, 40)],
    music: 'Calm felt piano over a soft pulse, building to a bright lift at the turn, no vocals.',
    open: [],
  }

  it('is accepted with timed beats and a music prompt', async () => {
    await expect(submitRound().handler(film)).resolves.toBe('ok')
  })

  it('goes back to the author when a beat ends before it starts', async () => {
    await expect(
      submitRound().handler({ ...film, beats: [beat(0, 5), beat(9, 8), beat(9, 40)] }),
    ).rejects.toThrow(/beat 2 ends before it starts/)
  })

  it('goes back to the author when the beats overlap', async () => {
    await expect(
      submitRound().handler({ ...film, beats: [beat(0, 6), beat(5, 20), beat(20, 40)] }),
    ).rejects.toThrow(/beat 2 starts before beat 1 ends/)
  })

  it('is accepted without a note for the score, which a carousel does not have', async () => {
    await expect(submitRound().handler({ ...film, music: undefined })).resolves.toBe('ok')
  })
})

describe('the note for the sound designer', () => {
  it('sends a done film without one back to the author', () => {
    expect(soundNoteProblems(FILM_PIECE, undefined)).toEqual([
      'a done film carries `music`, your note to the sound designer',
    ])
  })

  it('asks no note of a carousel', () => {
    expect(soundNoteProblems(carouselPiece('portrait'), undefined)).toEqual([])
  })
})
