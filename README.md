# LoopReel

LoopReel is an agentic app that makes videos of software products. You describe the product and
what the video should sell; a team of agents writes the script, records the voice-over, renders the
screens and cuts the film, then checks it before you see it.

It is built with [LoopZero](https://github.com/getloopscale/loopzero) and is part of
[LoopScale](https://getloopscale.com).

## What it makes

You pick one of four kinds of video when you ask for one:

| Kind     | What it shows                                                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Demo     | The product at work on its real screens, one flow from start to end, and what the user gets out of it.                                            |
| Launch   | A product or feature announcement: a hook in the first two seconds, a story with a turn, and the logo, call to action and site on the last frame. |
| Tutorial | How to do one thing in the product, step by step, with the screens in the order a user meets them and the narration explaining each step.         |
| Short    | A vertical 9:16 video for TikTok, Reels, YouTube Shorts and X, 15 to 60 seconds long, built around a single idea.                                 |

Each order produces a Brazilian Portuguese MP4 and an American English MP4. You can choose a
voice-over or tell the story in words on screen over music. The screen builder reconstructs the
interface in HTML and CSS from the brief, using fictional data. Check the screens against your
product before publishing, especially if the brief leaves out parts of the interface.

A video may play up how it feels to use the product, never the facts. Every number on screen traces
back to a source, and a price appears only when the product's owner has set one.

LoopReel only makes videos about a software product. Vlogs, a talking avatar without the product on
screen and generated images in place of the real screens are out of scope.

## Status

Order a video at `/videos` or through the API. The studio writes the script, builds the scenes and
renders both films. Open a film's review frames to jump to the moments the director saw. Watch
the transitions with sound before you publish. Four samples per chapter can miss a short glitch.

The work stops at four gates: the brief, the script, the storyboard and the final film. With the
autopilot on, which is the default, a creative director bot decides each gate: it approves, sends
the stage back with notes, or rejects the video. A stage can come back three times; the review after
that is always the owner's. A failed delivery check also sends the film to you, even on autopilot.

LoopReel measures how long a product screen is visible in the browser composition. It checks
the delivered MP4 separately for black frames, freezes and audio levels. The screen builder
classifies each asset as a working interface or a title card. A mislabeled card can skew the count.

## Getting started

Rendering needs Google Chrome, FFmpeg and ffprobe. Set `CHROME_PATH` if Chrome is installed
outside `/usr/bin/google-chrome`. For music and speech, set `ELEVENLABS_API_KEY` and point
`DATABASE_URL` at PostgreSQL. The studio records spending there before it calls a paid service.

```bash
npm install
npm run login:chatgpt   # once: the studio's bots run on your ChatGPT subscription
npm run dev
```

`npm run login:chatgpt` prints an address and a code. The credential is kept in `~/.loopreel`, apart
from any other app's login, and LoopZero refreshes it. `LLM_MODEL` points the bots at another model.

The chat agent on the home page uses its own model, set in `src/server/agents/chat.ts`; it needs one
provider key in `.env` (`cp .env.example .env`), such as `OPENROUTER_API_KEY` for the default
`openrouter/openai/gpt-4o-mini`.

### Ordering a video

```bash
curl -X POST http://localhost:3000/api/videos \
  -H 'content-type: application/json' -H 'origin: http://localhost:3000' -H 'x-loopzero-action: 1' \
  -d '{"kind":"demo","productName":"Acme Queue","brief":"What the product does and what the video should show."}'
```

| Route                          | What it does                                                                                                                            |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/videos`             | Orders a video and answers 201 with its id. `autopilot: false` sends every gate to you. An `Idempotency-Key` header makes a retry safe. |
| `GET /api/videos/:id`          | Whether the video is working, failed, waiting at a gate (which one, which round), approved or rejected.                                 |
| `POST /api/videos/:id/reviews` | Your review of the gate it waits at: `{"decision":"approve"}`, `{"decision":"revise","notes":"..."}` or `{"decision":"reject"}`.        |

The routes are open while LoopReel has no sign-in, so LoopZero only serves them on a local address.
The server saves workflow checkpoints in `.data/workflows` and video files in `.data/videos`.
PostgreSQL holds the job queue when configured. Otherwise the queue lives in memory. The studio
keeps pending review requests in memory and reopens them from suspended workflows after a restart.

## Commands

| What                 | Command                                 |
| -------------------- | --------------------------------------- |
| Run in development   | `npm run dev`                           |
| Build for production | `npm run build`                         |
| Serve the build      | `npm start`                             |
| Tests                | `npm test`                              |
| Types                | `npm run typecheck`                     |
| Lint and format      | `npm run lint` · `npm run format:check` |

## Contributing

Work happens on the `workspace` branch and reaches `develop` and `main` through pull requests. CI
runs types, lint, formatting, tests and the production build on every pull request, and a pull
request merges only when it is green.

## License

[Apache-2.0](LICENSE)
