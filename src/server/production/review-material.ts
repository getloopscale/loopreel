import type { Workflow } from 'loopzero-sdk/workflow'

import { VIDEO_LANGUAGES } from '../../shared/video'
import { videoStateSchema, type Authored, type VideoState } from './state'

/** The URL of one of a video's files. */
export const fileUrl = (videoId: string, file: string) => `/api/videos/${videoId}/files/${file}`

/** The film author's stills as a storyboard: one still of each beat, in each language. */
function authoredStoryboard(authored: Authored, url: (file: string) => string) {
  return {
    ratio: '16:9' as const,
    films: VIDEO_LANGUAGES.map((language) => ({
      language,
      duration: authored.beats.at(-1)?.end ?? 0,
      stills: authored.stills
        .filter((still) => still.language === language)
        .map((still) => ({
          chapter: still.beat,
          title: authored.beats[still.beat]?.text ?? '',
          at: still.at,
          file: still.file,
          product: true,
          url: url(still.file),
        })),
      problems: [],
    })),
  }
}

/** What a reviewer judges, read from the video's last checkpoint. */
export function materialOf(state: VideoState) {
  const id = state.request.videoId
  const url = (file: string) => fileUrl(id, file)
  return {
    request: state.request,
    brief: state.brief ?? null,
    script: state.script ?? null,
    artDirection: state.artDirection
      ? {
          ...state.artDirection,
          objects: state.artDirection.objects.map((o) => ({ ...o, url: url(o.file) })),
        }
      : null,
    narrations: (state.narrations ?? []).map((n) => ({
      language: n.language,
      lines: n.lines.map((line) => ({ ...line, url: line.file ? url(line.file) : undefined })),
    })),
    storyboard:
      state.authored && !state.animatic
        ? authoredStoryboard(state.authored, url)
        : state.animatic
          ? {
              ratio: state.animatic.ratio,
              films: state.animatic.films.map((film) => ({
                language: film.language,
                duration: film.timeline.duration,
                stills: film.sheet.stills.map((still) => ({ ...still, url: url(still.file) })),
                problems: film.sheet.problems,
              })),
            }
          : null,
    films: state.render
      ? state.render.films.map((film) => ({
          ...film,
          url: url(film.file),
          slides: film.slides?.map(url),
          withoutMusic: film.withoutMusic ? url(film.withoutMusic) : undefined,
          frames: (state.review?.films.find((r) => r.language === film.language)?.frames ?? []).map(
            (frame) => ({ ...frame, url: url(frame.file) }),
          ),
        }))
      : null,
    problems: state.review?.problems ?? [],
    decisions: state.decisions,
  }
}

/** The material of a video, or `undefined` when no run carries its id. */
export async function reviewMaterial(workflow: Pick<Workflow, 'history'>, videoId: string) {
  const last = (await workflow.history(videoId)).at(-1)
  return last ? materialOf(videoStateSchema.parse(last.state)) : undefined
}
