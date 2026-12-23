/**
 * The delivered MP4: the silent render, the narrated mix as the first and default audio track,
 * the music without narration as the second, subtitles that are there but off until the viewer
 * turns them on, and the chapters of the timeline. The file is made beside its destination and
 * moved there only once `probeDelivery` finds nothing wrong with it.
 */
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, open, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

import { z } from 'zod'

import type { VideoLanguage } from '../../../shared/video'
import {
  ffmetadataChapters,
  toSrt,
  type SubtitleCue,
  type Timeline,
} from '../../../shared/timeline'
import { probeFilm, RenderError, type FilmExpectation } from './render'

const run = promisify(execFile)

/** ISO 639-2 codes the MP4 tracks carry, and how each language names its tracks. */
const TRACKS: Record<
  VideoLanguage,
  { code: string; narrated: string; music: string; subtitles: string }
> = {
  'pt-BR': {
    code: 'por',
    narrated: 'Narração em português do Brasil',
    music: 'Trilha sem narração',
    subtitles: 'Português do Brasil',
  },
  'en-US': {
    code: 'eng',
    narrated: 'English narration',
    music: 'Music without narration',
    subtitles: 'English',
  },
}

export type Delivery = {
  /** The silent render. */
  video: string
  /** Narration and music, mixed. */
  narrated: string
  /** Music and effects alone; a film narrated over silence has none, and ships one audio track. */
  music?: string
  cues: readonly SubtitleCue[]
  timeline: Timeline
  language: VideoLanguage
  title: string
  /** Says what the viewer should know: a synthetic voice, made-up data. */
  comment: string
}

/**
 * The MP4 muxer marks every track enabled, so a player shows the subtitles even though their
 * disposition says otherwise. This clears the enabled flag in the subtitle track's header and
 * leaves every other byte of the file as it is.
 */
export async function disableSubtitleTrack(file: string): Promise<void> {
  const handle = await open(file, 'r+')
  try {
    const { size } = await handle.stat()
    const read = async (position: number, length: number) => {
      const buffer = Buffer.alloc(length)
      await handle.read(buffer, 0, length, position)
      return buffer
    }
    async function* boxes(from: number, to: number) {
      let at = from
      while (at + 8 <= to) {
        const head = await read(at, 16)
        let length = head.readUInt32BE(0)
        let header = 8
        if (length === 1) {
          length = Number(head.readBigUInt64BE(8))
          header = 16
        }
        if (length < header || at + length > to) return
        yield { type: head.toString('latin1', 4, 8), body: at + header, end: at + length }
        at += length
      }
    }
    for await (const moov of boxes(0, size)) {
      if (moov.type !== 'moov') continue
      for await (const trak of boxes(moov.body, moov.end)) {
        if (trak.type !== 'trak') continue
        let flagsAt: number | undefined
        let subtitles = false
        for await (const part of boxes(trak.body, trak.end)) {
          if (part.type === 'tkhd') flagsAt = part.body + 3
          if (part.type !== 'mdia') continue
          for await (const media of boxes(part.body, part.end)) {
            if (media.type !== 'hdlr') continue
            const handler = (await read(media.body + 8, 4)).toString('latin1')
            subtitles = ['sbtl', 'subt', 'text'].includes(handler)
          }
        }
        if (!subtitles || flagsAt === undefined) continue
        const flags = (await read(flagsAt, 1))[0]
        // Bit 0 is "enabled"; keep "in movie" and "in preview".
        await handle.write(Buffer.from([flags & ~1]), 0, 1, flagsAt)
        return
      }
    }
    throw new RenderError(`${file} has no subtitle track to turn off`)
  } finally {
    await handle.close()
  }
}

const probeSchema = z.object({
  streams: z.array(
    z.object({
      index: z.number(),
      codec_type: z.string(),
      codec_name: z.string().optional(),
      sample_rate: z.string().optional(),
      channels: z.number().optional(),
      duration: z.string().optional(),
      disposition: z.object({ default: z.number() }),
      tags: z.record(z.string(), z.string()).optional(),
    }),
  ),
  chapters: z.array(z.unknown()),
})

/** Every way a delivered file differs from what it must be; empty when it is right. */
export async function probeDelivery(
  file: string,
  expected: FilmExpectation & { chapters: number; language: VideoLanguage; audioTracks: 1 | 2 },
): Promise<string[]> {
  const problems = await probeFilm(file, expected)
  const { stdout } = await run('ffprobe', [
    '-v',
    'error',
    '-show_streams',
    '-show_chapters',
    '-of',
    'json',
    file,
  ])
  const info = probeSchema.parse(JSON.parse(stdout))
  const seconds = expected.frames / expected.fps
  const audio = info.streams.filter((s) => s.codec_type === 'audio')
  const subtitles = info.streams.filter((s) => s.codec_type === 'subtitle')
  if (audio.length !== expected.audioTracks)
    problems.push(`${audio.length} audio tracks, expected ${expected.audioTracks}`)
  audio.forEach((track, i) => {
    if (track.codec_name !== 'aac' || track.sample_rate !== '48000' || track.channels !== 2)
      problems.push(
        `audio track ${i} is ${track.codec_name} ${track.sample_rate} Hz x${track.channels}, expected aac 48000 Hz x2`,
      )
    if (Math.abs(Number(track.duration) - seconds) > 0.05)
      problems.push(`audio track ${i} lasts ${track.duration} s, expected ${seconds}`)
  })
  if (
    audio.map((track) => track.disposition.default).join() !==
    ['1', '0'].slice(0, expected.audioTracks).join()
  )
    problems.push('the narrated track must be the only default audio track')
  if (audio[0]?.tags?.language !== TRACKS[expected.language].code)
    problems.push(
      `the narrated track is tagged ${audio[0]?.tags?.language}, expected ${TRACKS[expected.language].code}`,
    )
  if (subtitles.length !== 1 || subtitles[0].codec_name !== 'mov_text')
    problems.push('expected one mov_text subtitle track')
  else if (subtitles[0].disposition.default !== 0)
    problems.push('the subtitles must be off by default')
  if (info.chapters.length !== expected.chapters)
    problems.push(`${info.chapters.length} chapters, expected ${expected.chapters}`)
  return problems
}

/** Assembles the delivered MP4 at `output`. */
export async function assembleFilm(delivery: Delivery, output: string, expected: FilmExpectation) {
  const names = TRACKS[delivery.language]
  await mkdir(dirname(output), { recursive: true })
  const work = await mkdtemp(join(dirname(output), '.assemble-'))
  try {
    await writeFile(join(work, 'subtitles.srt'), toSrt(delivery.cues))
    await writeFile(
      join(work, 'chapters.txt'),
      ffmetadataChapters(delivery.timeline, delivery.title),
    )
    const made = join(work, 'film.mp4')
    const music = delivery.music
    // The inputs in order: video, narrated, [music], subtitles, chapters.
    const subtitlesInput = music ? 3 : 2
    // prettier-ignore
    const args = [
      '-v', 'error', '-nostdin', '-y',
      '-i', delivery.video, '-i', delivery.narrated, ...(music ? ['-i', music] : []),
      '-i', join(work, 'subtitles.srt'), '-f', 'ffmetadata', '-i', join(work, 'chapters.txt'),
      '-map', '0:v:0', '-map', '1:a:0', ...(music ? ['-map', '2:a:0'] : []),
      '-map', `${subtitlesInput}:s:0`,
      '-map_metadata', String(subtitlesInput + 1), '-map_chapters', String(subtitlesInput + 1),
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-ac', '2', '-c:s', 'mov_text',
      '-t', String(expected.frames / expected.fps),
      '-disposition:a:0', 'default', ...(music ? ['-disposition:a:1', '0'] : []), '-disposition:s:0', '0',
      '-metadata', `title=${delivery.title}`, '-metadata', `comment=${delivery.comment}`,
      '-metadata:s:a:0', `language=${names.code}`, '-metadata:s:a:0', `title=${names.narrated}`,
      '-metadata:s:a:0', `handler_name=${names.narrated}`,
      ...(music
        ? ['-metadata:s:a:1', 'language=und', '-metadata:s:a:1', `title=${names.music}`,
           '-metadata:s:a:1', `handler_name=${names.music}`]
        : []),
      '-metadata:s:s:0', `language=${names.code}`, '-metadata:s:s:0', `handler_name=${names.subtitles}`,
      '-movflags', '+faststart',
      made,
    ]
    try {
      await run('ffmpeg', args, { maxBuffer: 8 << 20, timeout: 600_000 })
    } catch (error) {
      const out = error instanceof Error && 'stderr' in error ? String(error.stderr) : ''
      throw new RenderError(`ffmpeg could not assemble ${output}: ${out.trim().slice(-1500)}`, {
        cause: error,
      })
    }
    await disableSubtitleTrack(made)
    const problems = await probeDelivery(made, {
      ...expected,
      chapters: delivery.timeline.chapters.length,
      language: delivery.language,
      audioTracks: music ? 2 : 1,
    })
    if (problems.length > 0)
      throw new RenderError(`the assembled film is wrong: ${problems.join('; ')}`)
    await rename(made, output)
    return output
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
