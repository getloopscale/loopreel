import { useState, type FormEvent } from 'react'
import { Badge, Button, Input, MetaLine, Textarea } from 'loopzero-ui'
import { Link, Metadata } from 'loopzero/client'
import { useNavigate } from 'react-router'

import {
  filmMethodSchema,
  formatOf,
  narrationSchema,
  VIDEO_KINDS,
  videoFormatSchema,
  videoKindSchema,
  type FilmMethod,
  type Narration,
  type VideoFormat,
  type VideoKind,
} from '../../shared/video'
import { usePolled } from '../hooks/use-polled'
import { KIND_LABEL, stateLabel } from '../lib/video-labels'
import { videosApi } from '../lib/videos-api'

/** The videos: order a new one, and follow every one ordered here. */
export default function VideosPage() {
  const { data: videos, error } = usePolled(videosApi.list, 5000)
  return (
    <>
      <Metadata
        title="Videos · LoopReel"
        description="Order and follow the videos of your product."
      />
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 px-6 py-10">
        <h1 className="font-semibold text-xl tracking-tight">Videos</h1>
        <OrderForm />
        <section aria-labelledby="video-list" className="flex flex-col gap-3">
          <h2 id="video-list" className="font-medium text-sm">
            Ordered
          </h2>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              Could not read the videos: {error.message}
            </p>
          )}
          {videos && videos.length === 0 && (
            <p className="text-muted-foreground text-sm">
              No video yet. Order the first one above.
            </p>
          )}
          <ul className="flex flex-col divide-y divide-border/60 rounded-xl border border-border/60">
            {videos?.map((video) => {
              const state = stateLabel(video.state)
              return (
                <li key={video.videoId}>
                  <Link
                    to={`/videos/${video.videoId}`}
                    className="flex items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-muted/50"
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium text-sm">{video.productName}</span>
                      <span className="text-muted-foreground text-xs">
                        <MetaLine
                          items={[
                            KIND_LABEL[video.kind],
                            new Date(video.orderedAt).toLocaleString(),
                          ]}
                        />
                      </span>
                    </span>
                    <Badge variant={state.tone}>{state.text}</Badge>
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
      </div>
    </>
  )
}

function OrderForm() {
  const navigate = useNavigate()
  const [productName, setProductName] = useState('')
  const [kind, setKind] = useState<VideoKind>('launch')
  const [method, setMethod] = useState<FilmMethod>('storyboard')
  const [narration, setNarration] = useState<Narration>('voice')
  const [format, setFormat] = useState<VideoFormat>('landscape')
  // A carousel is the film author's, read and never narrated, in 4:5 or 1:1.
  const carousel = kind === 'carousel'
  // The film author writes a film in words on screen, at 16:9.
  const byAuthor = carousel || method === 'author'
  const [brief, setBrief] = useState('')
  const [autopilot, setAutopilot] = useState(true)
  const [sending, setSending] = useState(false)
  const [failure, setFailure] = useState<string | undefined>(undefined)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setSending(true)
    setFailure(undefined)
    try {
      const videoId = await videosApi.order({
        productName,
        kind,
        brief,
        autopilot,
        method: byAuthor ? 'author' : method,
        narration: byAuthor ? 'none' : narration,
        format: carousel ? format : byAuthor ? 'landscape' : format,
      })
      void navigate(`/videos/${videoId}`)
    } catch (caught) {
      setFailure(caught instanceof Error ? caught.message : String(caught))
      setSending(false)
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      aria-labelledby="order-title"
      className="flex flex-col gap-4 rounded-xl border border-border/60 bg-card p-5"
    >
      <h2 id="order-title" className="font-medium text-sm">
        Order a video
      </h2>
      <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
        <label className="flex flex-col gap-1.5 text-sm">
          Product
          <Input
            required
            maxLength={120}
            value={productName}
            onChange={(event) => setProductName(event.target.value)}
            placeholder="Acme Queue"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          Kind
          <select
            value={kind}
            onChange={(event) => {
              const chosen = videoKindSchema.parse(event.target.value)
              setKind(chosen)
              setFormat(formatOf({ kind: chosen }))
            }}
            className="h-9 rounded-lg border border-border bg-background px-3 text-sm"
          >
            {VIDEO_KINDS.map((option) => (
              <option key={option} value={option}>
                {KIND_LABEL[option]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="flex flex-col gap-1.5 text-sm">
        Made by
        <select
          disabled={carousel}
          value={carousel ? 'author' : method}
          onChange={(event) => setMethod(filmMethodSchema.parse(event.target.value))}
          className="h-9 rounded-lg border border-border bg-background px-3 text-sm"
        >
          <option value="storyboard">The storyboard crew: art, screens, narration, animatic</option>
          <option value="author">The film author: one page, words on screen</option>
        </select>
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-sm">
          Story told by
          <select
            disabled={byAuthor}
            value={byAuthor ? 'none' : narration}
            onChange={(event) => setNarration(narrationSchema.parse(event.target.value))}
            className="h-9 rounded-lg border border-border bg-background px-3 text-sm"
          >
            <option value="voice">A narrator, over the score</option>
            <option value="none">
              {carousel ? 'Words on each slide' : 'Words on screen, over the score'}
            </option>
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          Format
          <select
            disabled={byAuthor && !carousel}
            value={byAuthor && !carousel ? 'landscape' : format}
            onChange={(event) => setFormat(videoFormatSchema.parse(event.target.value))}
            className="h-9 rounded-lg border border-border bg-background px-3 text-sm"
          >
            {carousel ? (
              <>
                <option value="portrait">Portrait 4:5 (LinkedIn, Instagram feed)</option>
                <option value="square">Square 1:1</option>
              </>
            ) : (
              <>
                <option value="landscape">Landscape 16:9 (YouTube, site, demo)</option>
                <option value="vertical">Vertical 9:16 (Shorts, Reels, TikTok)</option>
              </>
            )}
          </select>
        </label>
      </div>
      <label className="flex flex-col gap-1.5 text-sm">
        What the video is about
        <Textarea
          required
          maxLength={4000}
          rows={4}
          value={brief}
          onChange={(event) => setBrief(event.target.value)}
          placeholder="Launch the new approval queue for support teams: who it is for, what changes for them."
        />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={!autopilot}
          onChange={(event) => setAutopilot(!event.target.checked)}
        />
        I review every gate myself (otherwise the creative director decides)
      </label>
      {failure && (
        <p role="alert" className="text-destructive text-sm">
          The order was refused: {failure}
        </p>
      )}
      <div>
        <Button type="submit" variant="primary" disabled={sending}>
          {sending ? 'Ordering…' : 'Order the video'}
        </Button>
      </div>
    </form>
  )
}
