import type { Workflow } from 'loopzero-sdk/workflow'

import { videoStateSchema, type VideoState } from './make-video'

/** The URL of one of a video's files. */
export const fileUrl = (videoId: string, file: string) => `/api/videos/${videoId}/files/${file}`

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
    storyboard: state.animatic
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
