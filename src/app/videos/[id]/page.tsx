import { useRef, useState, type ReactNode } from 'react'
import { Badge, Button, MetaLine, Textarea } from 'loopzero-ui'
import { Link, Metadata } from 'loopzero/client'
import { useParams } from 'react-router'

import type { VideoStatus } from '../../../shared/video'
import { usePolled } from '../../hooks/use-polled'
import { GATE_LABEL, KIND_LABEL, stateLabel } from '../../lib/video-labels'
import { videosApi, type VideoMaterial } from '../../lib/videos-api'

const LANGUAGE_LABEL: Record<string, string> = { 'pt-BR': 'Português', 'en-US': 'English' }

/** One video: where it is, the review it waits for, and everything made so far. */
export default function VideoPage() {
  const { id = '' } = useParams()
  const status = usePolled(() => videosApi.status(id), 4000)
  const material = usePolled(() => videosApi.material(id), 6000)
  const refresh = () => Promise.all([status.refresh(), material.refresh()])
  const video = material.data

  return (
    <>
      <Metadata title={`${video?.request.productName ?? 'Video'} · LoopReel`} />
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-6 py-10">
        <Link to="/videos" className="text-muted-foreground text-sm hover:text-foreground">
          ← Videos
        </Link>
        {/* Until its first step runs a video has no material yet, and the route answers 404. */}
        {!video && status.data?.status === 'not_started' && (
          <p className="text-muted-foreground text-sm">
            Queued. The strategist starts in a moment.
          </p>
        )}
        {(status.error ?? (material.error && status.data?.status !== 'not_started' && !video)) && (
          <p role="alert" className="text-destructive text-sm">
            {(status.error ?? material.error)?.message}
          </p>
        )}
        {video && (
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-semibold text-xl tracking-tight">{video.request.productName}</h1>
              <p className="text-muted-foreground text-sm">
                <MetaLine
                  items={[
                    KIND_LABEL[video.request.kind],
                    status.data?.status === 'waiting' &&
                    status.data.gate === 'approve-film' &&
                    video.problems.length > 0
                      ? 'A delivery check failed. This film needs your review.'
                      : video.request.autopilot
                        ? 'The creative director reviews'
                        : 'You review every gate',
                  ]}
                />
              </p>
            </div>
            {status.data && <StateBadge state={status.data} />}
          </header>
        )}
        {status.data && <NextAction id={id} state={status.data} onDone={refresh} />}
        {video && <Material video={video} />}
      </div>
    </>
  )
}

function StateBadge({ state }: { state: VideoStatus }) {
  const label = stateLabel(state)
  return (
    <Badge variant={label.tone} size="lg">
      {label.text}
      {state.status === 'working' ? `: ${state.step}` : ''}
    </Badge>
  )
}

/** What the owner can do now: review the gate the video waits at, or try a failed video again. */
function NextAction({
  id,
  state,
  onDone,
}: {
  id: string
  state: VideoStatus
  onDone: () => Promise<unknown>
}) {
  const [notes, setNotes] = useState('')
  const [sending, setSending] = useState(false)
  const [failure, setFailure] = useState<string | undefined>(undefined)

  async function act(action: () => Promise<unknown>) {
    setSending(true)
    setFailure(undefined)
    try {
      await action()
      setNotes('')
      await onDone()
    } catch (caught) {
      setFailure(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setSending(false)
    }
  }

  if (state.status === 'failed') {
    return (
      <Panel title="The video failed">
        <p className="text-muted-foreground text-sm">It stopped after {state.afterStep}.</p>
        <div>
          <Button disabled={sending} onClick={() => void act(() => videosApi.retry(id))}>
            Try again from there
          </Button>
        </div>
        {failure && <p className="text-destructive text-sm">{failure}</p>}
      </Panel>
    )
  }
  if (state.status !== 'waiting') return null

  const trimmed = notes.trim()
  const optionalNotes = trimmed ? { notes: trimmed } : {}
  return (
    <Panel title={`Review the ${GATE_LABEL[state.gate].toLowerCase()}, round ${state.round}`}>
      <Textarea
        rows={3}
        maxLength={2000}
        value={notes}
        onChange={(event) => setNotes(event.target.value)}
        placeholder={
          state.ownerOnly
            ? 'Every revision was used: approve or reject.'
            : 'Notes for the team. Required to ask for a revision.'
        }
      />
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          disabled={sending}
          onClick={() =>
            void act(() => videosApi.review(id, { decision: 'approve', ...optionalNotes }))
          }
        >
          Approve
        </Button>
        {!state.ownerOnly && (
          <Button
            variant="secondary"
            disabled={sending || !trimmed}
            onClick={() =>
              void act(() => videosApi.review(id, { decision: 'revise', notes: trimmed }))
            }
          >
            Ask for a revision
          </Button>
        )}
        <Button
          variant="destructive"
          disabled={sending}
          onClick={() =>
            void act(() => videosApi.review(id, { decision: 'reject', ...optionalNotes }))
          }
        >
          Reject
        </Button>
      </div>
      {failure && <p className="text-destructive text-sm">{failure}</p>}
    </Panel>
  )
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border/60 bg-card p-5">
      <h2 className="font-medium text-sm">{title}</h2>
      {children}
    </section>
  )
}

function FilmPlayer({ film }: { film: NonNullable<VideoMaterial['films']>[number] }) {
  const player = useRef<HTMLVideoElement>(null)
  const language = LANGUAGE_LABEL[film.language] ?? film.language
  function inspect(at: number) {
    const video = player.current
    if (!video) return
    if (!video.paused) video.pause()
    video.currentTime = at
    video.focus()
  }
  return (
    <figure className="flex min-w-0 flex-col gap-2">
      <video
        ref={player}
        aria-label={language}
        controls
        preload="metadata"
        src={film.url}
        className="w-full rounded-lg bg-black"
      />
      <div className="flex items-center justify-between text-muted-foreground text-xs">
        <span>
          <MetaLine items={[language, `${film.seconds.toFixed(1)} s`]} />
        </span>
        <span className="flex gap-3">
          {film.withoutMusic && (
            <a
              href={film.withoutMusic}
              download
              className="hover:text-foreground"
              title="Sound effects only, to lay your own music under"
            >
              Download without music
            </a>
          )}
          <a href={film.url} download className="hover:text-foreground">
            Download
          </a>
        </span>
      </div>
      {film.frames.length > 0 && (
        <details className="rounded-lg border border-border/60 text-sm">
          <summary className="cursor-pointer p-3 font-medium">Review frames in {language}</summary>
          <ol className="flex max-h-96 flex-col gap-4 overflow-y-auto p-3 pt-0">
            {film.frames.map((frame) => (
              <li key={frame.chapter} className="flex flex-col gap-2">
                <a href={frame.url} target="_blank" rel="noreferrer">
                  <img
                    loading="lazy"
                    src={frame.url}
                    alt={`Chapter ${frame.chapter + 1} in ${language}`}
                    className="w-full rounded-md"
                  />
                </a>
                <div className="flex flex-wrap items-center gap-1 text-xs tabular-nums">
                  <span className="mr-auto">Chapter {frame.chapter + 1}</span>
                  {(frame.times ?? [frame.at]).map((at) => (
                    <button
                      type="button"
                      key={at}
                      onClick={() => inspect(at)}
                      className="rounded bg-muted px-2 py-2 hover:underline"
                      aria-label={`${language}, chapter ${frame.chapter + 1}, ${at} s`}
                    >
                      {at.toFixed(2)} s
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ol>
        </details>
      )}
    </figure>
  )
}

/** A delivered carousel of one language: its slides in order, each one and the PDF to download. */
function CarouselSlides({
  film,
  slides,
}: {
  film: NonNullable<VideoMaterial['films']>[number]
  slides: readonly string[]
}) {
  const language = LANGUAGE_LABEL[film.language] ?? film.language
  return (
    <figure className="flex min-w-0 flex-col gap-2">
      <ol className="grid grid-cols-3 gap-2">
        {slides.map((slide, i) => (
          <li key={slide}>
            <a href={slide} target="_blank" rel="noreferrer">
              <img
                loading="lazy"
                src={slide}
                alt={`Slide ${i + 1} in ${language}`}
                className="w-full rounded-md"
              />
            </a>
          </li>
        ))}
      </ol>
      <div className="flex items-center justify-between text-muted-foreground text-xs">
        <span>
          <MetaLine items={[language, `${slides.length} slides`]} />
        </span>
        <a href={film.url} download className="hover:text-foreground">
          Download PDF
        </a>
      </div>
    </figure>
  )
}

/** Everything made so far, the latest work first. */
function Material({ video }: { video: VideoMaterial }) {
  const vertical = video.storyboard?.ratio === '9:16'
  return (
    <div className="flex flex-col gap-8">
      {video.films && (
        <Panel title={video.request.kind === 'carousel' ? 'Carousel' : 'Films'}>
          <div className={`grid gap-4 ${vertical ? 'sm:grid-cols-3' : 'md:grid-cols-2'}`}>
            {video.films.map((film) =>
              film.slides ? (
                <CarouselSlides key={film.language} film={film} slides={film.slides} />
              ) : (
                <FilmPlayer key={film.language} film={film} />
              ),
            )}
          </div>
          {video.problems.length > 0 && <Problems items={video.problems} />}
        </Panel>
      )}

      {video.storyboard && (
        <Panel title="Storyboard">
          {video.storyboard.films.map((film) => (
            <div key={film.language} className="flex flex-col gap-2">
              <h3 className="text-muted-foreground text-xs">
                <MetaLine
                  items={[
                    LANGUAGE_LABEL[film.language] ?? film.language,
                    `${film.duration.toFixed(1)} s`,
                  ]}
                />
              </h3>
              <ol
                className={`grid gap-2 ${vertical ? 'grid-cols-3 sm:grid-cols-6' : 'grid-cols-2 sm:grid-cols-4'}`}
              >
                {film.stills.map((still) => (
                  <li key={still.file} className="flex flex-col gap-1">
                    <img
                      src={still.url}
                      alt={`Chapter ${still.chapter + 1}: ${still.title}`}
                      className="w-full rounded-md border border-border/60"
                    />
                    <span className="flex justify-between gap-2 text-muted-foreground text-xs">
                      <span className="truncate">
                        {still.chapter + 1}. {still.title}
                      </span>
                      <span className="shrink-0">{still.at.toFixed(1)} s</span>
                    </span>
                  </li>
                ))}
              </ol>
              {film.problems.length > 0 && (
                <Problems
                  items={film.problems.map((p) => `Chapter ${p.chapter + 1}: ${p.problem}`)}
                />
              )}
            </div>
          ))}
        </Panel>
      )}

      {video.narrations.length > 0 && (
        <Panel title="Narration">
          <div className="grid gap-4 md:grid-cols-2">
            {video.narrations.map((narration) => (
              <ol key={narration.language} className="flex flex-col gap-2">
                <h3 className="text-muted-foreground text-xs">
                  {LANGUAGE_LABEL[narration.language] ?? narration.language}
                </h3>
                {narration.lines.map((line, i) => (
                  <li key={line.file ?? i} className="flex flex-col gap-1 text-sm">
                    <span>{line.text}</span>
                    {line.url && (
                      <audio controls preload="none" src={line.url} className="h-8 w-full" />
                    )}
                  </li>
                ))}
              </ol>
            ))}
          </div>
        </Panel>
      )}

      {video.artDirection && (
        <Panel title="Art direction">
          <p className="text-muted-foreground text-sm">
            Background: {video.artDirection.background}
          </p>
          {video.artDirection.objects.length > 0 && (
            <div className="flex flex-wrap gap-4">
              {video.artDirection.objects.map((object) => (
                <figure key={object.name} className="flex w-48 flex-col gap-1">
                  <img
                    src={object.url}
                    alt={object.subject}
                    className="rounded-md border border-border/60"
                  />
                  <figcaption className="text-muted-foreground text-xs">
                    {object.subject}
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
          <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm">
            {video.artDirection.shots.map((shot, index) => (
              <li key={index}>
                {shot.focus}
                <span className="text-muted-foreground">
                  {': '}
                  {[shot.transition, shot.object].filter(Boolean).join(', ')}
                </span>
              </li>
            ))}
          </ol>
        </Panel>
      )}

      {video.script && (
        <Panel title="Script">
          <ol className="flex flex-col gap-3">
            {video.script.beats.map((beat, index) => (
              <li key={index} className="grid gap-1 text-sm md:grid-cols-[6rem_1fr]">
                <span className="font-medium capitalize">{beat.beat}</span>
                <div className="flex flex-col gap-1">
                  <span className="text-muted-foreground">{beat.onScreen}</span>
                  <span>“{beat.voiceover['pt-BR']}”</span>
                  <span className="text-muted-foreground">“{beat.voiceover['en-US']}”</span>
                </div>
              </li>
            ))}
          </ol>
        </Panel>
      )}

      {video.brief && (
        <Panel title="Brief">
          <dl className="grid gap-2 text-sm md:grid-cols-[10rem_1fr]">
            <dt className="text-muted-foreground">Audience</dt>
            <dd>{video.brief.audience}</dd>
            <dt className="text-muted-foreground">Pain</dt>
            <dd>{video.brief.pain}</dd>
            <dt className="text-muted-foreground">Promise</dt>
            <dd>{video.brief.promise}</dd>
            <dt className="text-muted-foreground">Claims</dt>
            <dd>
              {video.brief.claims.length === 0 ? (
                'none'
              ) : (
                <ul className="flex flex-col gap-1">
                  {video.brief.claims.map((claim) => (
                    <li key={claim}>{claim}</li>
                  ))}
                </ul>
              )}
            </dd>
            <dt className="text-muted-foreground">Call to action</dt>
            <dd>{video.brief.callToAction}</dd>
            <dt className="text-muted-foreground">Length</dt>
            <dd>{video.brief.durationSeconds} s</dd>
          </dl>
        </Panel>
      )}

      <Panel title="Order">
        <p className="whitespace-pre-wrap text-sm">{video.request.brief}</p>
      </Panel>
    </div>
  )
}

function Problems({ items }: { items: string[] }) {
  return (
    <ul className="flex flex-col gap-1 text-sm text-warning">
      {items.map((item) => (
        <li key={item}>⚠ {item}</li>
      ))}
    </ul>
  )
}
