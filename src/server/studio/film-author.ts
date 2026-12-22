/**
 * The film author: one bot writes the whole film as one HTML page, looks at its own frames and
 * fixes them until the film holds, the way the reference film was made. The other crafts hand it
 * locked material (brief, story, screens); none of them draws inside its frames.
 *
 * The bot works in a folder of its own with file tools confined to it, a tool that shows it any
 * instants of the film as one contact sheet, and a tool that checks the page the way the renderer
 * will draw it.
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { access, appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

import { Tool, type CustomTool } from 'loopzero-sdk'
import { createEditFileTool, createReadFileTool, createWriteFileTool } from 'loopzero-sdk-tools'
import { z } from 'zod'

import { authoredStills, openAuthoredFilm, paintCost } from '../film/authored'
import { BotDidNotSubmitError, runStudioBot } from './ask'
import { FILM_AUTHOR_CRAFT } from './film-author-craft'
import { asData } from './stages'

const run = promisify(execFile)

/** The kit, the starting page and the fonts every authored film begins from. */
export const FILM_AUTHOR_ASSETS = resolve(
  process.env.LOOPREEL_ASSETS_DIR ?? 'assets',
  'film-author',
)

/** The page the renderer opens inside the author's folder. */
export const FILM_PAGE = 'index.html'

/** Languages an authored film is drawn in, from the same page. */
export const FILM_LANGUAGES = ['en-US', 'pt-BR'] as const
export type FilmLanguage = (typeof FILM_LANGUAGES)[number]

/**
 * Puts the kit, the fonts and, when the folder has no page yet, the starting page into `dir`. A
 * page already there is the author's work and is kept.
 */
export async function prepareFilmFolder(dir: string): Promise<void> {
  await cp(join(FILM_AUTHOR_ASSETS, 'kit.js'), join(dir, 'kit.js'))
  await cp(join(FILM_AUTHOR_ASSETS, 'fonts'), join(dir, 'fonts'), { recursive: true })
  const page = join(dir, FILM_PAGE)
  if (!(await exists(page))) await cp(join(FILM_AUTHOR_ASSETS, 'template.html'), page)
}

/** The plan the author writes before any code, in its folder. */
export const PLAN = 'PLAN.md'

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  )

/** Most instants one look may ask for: one contact sheet of four columns. */
export const MOST_INSTANTS = 12
const COLUMNS = 4
const CELL_WIDTH = 640
const CELL_HEIGHT = 360

/**
 * Draws `times` of the film in `dir` in `language` and tiles them, in the order given, into one
 * JPEG with each instant's time written in its corner. Returns the JPEG.
 */
export async function contactSheetOfFilm(
  dir: string,
  times: readonly number[],
  language: FilmLanguage,
): Promise<Buffer> {
  if (times.length < 1 || times.length > MOST_INSTANTS)
    throw new RangeError(`a look takes 1 to ${MOST_INSTANTS} instants, not ${times.length}`)
  const work = await mkdtemp(join(dir, '.look-'))
  try {
    const stills = await authoredStills(join(dir, FILM_PAGE), times, work, language)
    const font = join(FILM_AUTHOR_ASSETS, 'fonts', 'Inter.ttf').replaceAll(':', '\\:')
    const cells = stills.map(
      (_, i) =>
        `[${i}:v]scale=${CELL_WIDTH}:${CELL_HEIGHT},drawtext=fontfile=${font}:text='${times[i]?.toFixed(2)} s':x=12:y=10:fontsize=26:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=6[c${i}]`,
    )
    const rows = Math.ceil(stills.length / COLUMNS)
    // Fill the last row with black cells so the sheet stays a grid.
    const blanks = rows * COLUMNS - stills.length
    const blankCells = Array.from(
      { length: blanks },
      (_, i) => `color=c=black:s=${CELL_WIDTH}x${CELL_HEIGHT}:d=1[b${i}]`,
    )
    const labels = [
      ...stills.map((_, i) => `[c${i}]`),
      ...Array.from({ length: blanks }, (_, i) => `[b${i}]`),
    ]
    const layout = labels
      .map((_, i) => `${(i % COLUMNS) * CELL_WIDTH}_${Math.floor(i / COLUMNS) * CELL_HEIGHT}`)
      .join('|')
    const sheet = join(work, 'sheet.jpg')
    await run('ffmpeg', [
      '-nostdin',
      '-v',
      'error',
      '-y',
      ...stills.flatMap((file) => ['-i', file]),
      '-filter_complex',
      [
        ...cells,
        ...blankCells,
        `${labels.join('')}xstack=inputs=${labels.length}:layout=${layout}[out]`,
      ].join(';'),
      '-map',
      '[out]',
      '-frames:v',
      '1',
      '-q:v',
      '3',
      sheet,
    ])
    return await readFile(sheet)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

/** What the film must be before it may be rendered. */
export type FilmLimits = { minSeconds: number; maxSeconds: number }

export type FilmCheck = {
  duration: number
  msPerFrame: number
  msPerFrameWithoutFilters: number
  /** Every reason the film may not be rendered yet; empty when it may. */
  problems: string[]
}

/** A frame may take at most this many times longer to paint than the same frame without filters. */
export const PAINT_RATIO_MAX = 2

/**
 * Checks the page the way the renderer will draw it, in every language: it gets ready, declares a
 * length within `limits`, reaches nothing outside its folder, draws the same picture for an
 * instant whatever was drawn before, and paints a frame without filters doubling the time.
 */
export async function checkFilm(dir: string, limits: FilmLimits): Promise<FilmCheck> {
  const page = join(dir, FILM_PAGE)
  const problems: string[] = []
  let duration = 0
  for (const language of FILM_LANGUAGES) {
    let film
    try {
      film = await openAuthoredFilm(page, language)
    } catch (error) {
      problems.push(`${language}: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    try {
      duration = film.duration
      if (film.duration < limits.minSeconds || film.duration > limits.maxSeconds)
        problems.push(
          `${language}: the film lasts ${film.duration} s; it must last ${limits.minSeconds} to ${limits.maxSeconds} s`,
        )
      const early = film.duration * 0.2
      const late = film.duration * 0.8
      const direct = await film.frame(early)
      await film.frame(late)
      if (!(await film.frame(early)).equals(direct))
        problems.push(
          `${language}: the frame at ${early.toFixed(2)} s changes after seeking to ${late.toFixed(2)} s; seek(t) must draw from t alone`,
        )
      for (const url of new Set(film.blockedRequests()))
        problems.push(`${language}: the page requested ${url}; use only files in its own folder`)
    } finally {
      await film.close()
    }
  }
  if (problems.length > 0) return { duration, msPerFrame: 0, msPerFrameWithoutFilters: 0, problems }
  const cost = await paintCost(page, FILM_LANGUAGES[0])
  if (cost.msPerFrame > PAINT_RATIO_MAX * cost.msPerFrameWithoutFilters)
    problems.push(
      `a frame takes ${cost.msPerFrame.toFixed(0)} ms to paint, ${(cost.msPerFrame / cost.msPerFrameWithoutFilters).toFixed(1)} times the ${cost.msPerFrameWithoutFilters.toFixed(0)} ms it takes without filters (${cost.filteredElements} filtered elements); remove CSS filter, backdrop-filter and SVG filter`,
    )
  return {
    duration,
    msPerFrame: cost.msPerFrame,
    msPerFrameWithoutFilters: cost.msPerFrameWithoutFilters,
    problems,
  }
}

/** Where the contact sheets the author looked at are kept, inside its folder. */
export const LOOKS = '.looks'

const lookResult = z.union([
  z.object({ ok: z.literal(true), file: z.string() }),
  z.object({ ok: z.literal(false), error: z.string() }),
])

const lookInput = z.object({
  times: z
    .array(z.number().min(0))
    .min(1)
    .max(MOST_INSTANTS)
    .describe(`Instants of the film to draw, in seconds, 1 to ${MOST_INSTANTS}.`),
  language: z.enum(FILM_LANGUAGES).default('en-US'),
})

/**
 * The tools the film author works with in `dir`: read, write and edit files there, look at
 * instants of the film, and check it before it is rendered.
 */
export function filmAuthorTools(dir: string, limits: FilmLimits): CustomTool[] {
  let looks = 0
  const look = Tool.create({
    name: 'look_at_film',
    description: `Draws the given instants of the film (${FILM_PAGE} in your folder) at 1920x1080 and shows them to you as one contact sheet, four per row, each labelled with its time. Use it to judge layout, legibility, motion between instants and transitions.`,
    inputSchema: lookInput,
    // The handler keeps only the sheet's path in its result. The picture is read when it is shown,
    // so a transcript that repeats raw tool output repeats a path, not a megabyte of base64.
    handler: async ({ times, language }) => {
      try {
        const sheet = await contactSheetOfFilm(dir, times, language)
        looks += 1
        const file = join(dir, LOOKS, `look-${String(looks).padStart(3, '0')}.jpg`)
        await mkdir(join(dir, LOOKS), { recursive: true })
        await writeFile(file, sheet)
        return JSON.stringify({ ok: true, file })
      } catch (error) {
        return JSON.stringify({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    },
    toModelOutput: (output) => {
      const result = lookResult.parse(JSON.parse(output))
      if (!result.ok) return `The film could not be drawn: ${result.error}`
      const data = readFileSync(result.file).toString('base64')
      return [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } }]
    },
  })
  const check = Tool.create({
    name: 'check_film',
    description:
      'Checks the film the way the renderer will draw it, in both languages: ready, length, no network, deterministic seek, paint cost. Returns the problems to fix; an empty list means it may be rendered.',
    inputSchema: z.object({}),
    handler: async () => JSON.stringify(await checkFilm(dir, limits)),
  })
  return [
    createReadFileTool({ projectRoot: dir, lineNumbers: true }),
    withFileState(createWriteFileTool({ projectRoot: dir }), dir),
    withFileState(createEditFileTool({ projectRoot: dir }), dir),
    look,
    check,
  ]
}

/**
 * `tool` whose result also names the size and hash of the file it changed. A run of edits that
 * each answer "ok" reads to LoopZero's loop detector as calls that change nothing, and it stops
 * the round in the middle of real work.
 */
export function withFileState(tool: CustomTool, dir: string): CustomTool {
  return {
    ...tool,
    handler: async (input, ctx) => {
      const result = await tool.handler(input, ctx)
      const path = typeof input.path === 'string' ? input.path : undefined
      if (typeof result !== 'string' || !path) return result
      const bytes = await readFile(resolve(dir, path)).catch(() => undefined)
      if (!bytes) return result
      const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12)
      return `${result}\n${path} is now ${bytes.length} bytes, sha256 ${hash}.`
    },
  }
}

/** What the film author hands back with the finished page. */
export const authoredFilmSchema = z.object({
  title: z.string().trim().min(1).max(120),
  /** One sentence per beat: what the viewer sees and when. */
  beats: z.array(z.string().trim().min(1).max(400)).min(3).max(12),
  /** What the author would fix next, if anything; an empty list when nothing. */
  open: z.array(z.string().trim().min(1).max(400)).max(10),
})
export type AuthoredFilm = z.infer<typeof authoredFilmSchema>

/**
 * What the author submits at the end of each round of work: `continue` with the notes it reads at
 * the start of the next round, or `done` with the finished film.
 */
export const roundSchema = z
  .object({
    status: z.enum(['continue', 'done']),
    /** What it did this round and what it does next. Required to continue. */
    next: z.string().trim().min(1).max(3000).optional(),
    ...authoredFilmSchema.partial().shape,
  })
  .superRefine((round, ctx) => {
    if (round.status === 'continue' && !round.next)
      ctx.addIssue({ code: 'custom', path: ['next'], message: 'say what you do next round' })
    if (round.status === 'done' && !authoredFilmSchema.safeParse(round).success)
      ctx.addIssue({ code: 'custom', message: 'a done round carries title, beats and open' })
  })

/** The notes the author leaves itself between rounds, in its folder. */
export const NOTES = 'NOTES.md'

/** Rounds of work on one film, each starting from a fresh context and the files on disk. */
export const AUTHOR_ROUNDS = 12
/** Model turns in one round: a look and its fixes, or a stretch of writing. */
export const ROUND_TURNS = 16
/**
 * The longest the author may work on one film. The studio's models run on subscriptions that do
 * not report a cost per call, so the work is bounded by rounds, turns and time rather than dollars.
 */
export const AUTHOR_MINUTES = 150

/**
 * The note left for a round that ended without `submit_round`: what the author last said is
 * usually what it was about to do, so the next round can pick it up.
 */
export function unsubmittedRound(round: number, lastWords: string): string {
  const said = lastWords ? `\n\nYour last words in it were: ${lastWords}` : ''
  return `\n## Round ${round}\n\nThe round ended before you submitted it: it ran out of turns, or a turn had no tool call. Check what changed in your files.${said}\n`
}

/** The author used every round without submitting a finished film. */
export class FilmNotFinishedError extends Error {
  override name = 'FilmNotFinishedError'
  constructor(dir: string, rounds: number) {
    super(`the film author did not finish the film in ${dir} within ${rounds} rounds`)
  }
}

/**
 * Has the film author write the film of `brief` in `dir`, look at it and fix it, and returns what it
 * submits once `check_film` passes. The page is `dir/index.html`; render it with
 * `renderAuthoredFilm`.
 *
 * The work runs in rounds. Each round starts a fresh conversation with the brief, the craft and the
 * files on disk: the plan, the page and the notes the author left itself at the end of the round
 * before. A conversation that carried every version of a 30 KB page and every contact sheet would
 * outgrow the model's context within one film. A submission marked done while the check still
 * fails goes back to the author.
 */
export async function authorFilm(input: {
  dir: string
  brief: string
  limits?: FilmLimits
  signal?: AbortSignal
}): Promise<AuthoredFilm> {
  const limits = input.limits ?? { minSeconds: 35, maxSeconds: 45 }
  await prepareFilmFolder(input.dir)
  const signal = AbortSignal.any([
    AbortSignal.timeout(AUTHOR_MINUTES * 60_000),
    ...(input.signal ? [input.signal] : []),
  ])
  const tools = filmAuthorTools(input.dir, limits)
  const notes = join(input.dir, NOTES)
  for (let round = 1; round <= AUTHOR_ROUNDS; round++) {
    const earlier = await exists(join(input.dir, PLAN))
    let submitted
    try {
      submitted = await runStudioBot({
        handle: 'film-author',
        task: FILM_AUTHOR_CRAFT,
        message: [
          asData('brief', input.brief),
          `This is round ${round} of at most ${AUTHOR_ROUNDS}.`,
          earlier
            ? `Your folder holds ${PLAN}, ${FILM_PAGE} and ${NOTES}, the notes you left yourself at the end of each earlier round. Read ${NOTES} and ${PLAN} first, then continue the work.`
            : `Your folder holds the starting page. Begin with ${PLAN}.`,
        ].join('\n\n'),
        schema: roundSchema,
        submitWith: 'submit_round',
        beforeSubmit: async (submission) =>
          roundSchema.safeParse(submission).data?.status === 'done'
            ? (await checkFilm(input.dir, limits)).problems
            : [],
        tools,
        turns: ROUND_TURNS,
        budgetUsd: Number.POSITIVE_INFINITY,
        signal,
      })
    } catch (error) {
      if (!(error instanceof BotDidNotSubmitError)) throw error
      await appendFile(notes, unsubmittedRound(round, error.lastWords))
      continue
    }
    if (submitted.status === 'done') return authoredFilmSchema.parse(submitted)
    await appendFile(notes, `\n## Round ${round}\n\n${submitted.next ?? ''}\n`)
  }
  throw new FilmNotFinishedError(input.dir, AUTHOR_ROUNDS)
}
