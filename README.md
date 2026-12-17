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

Every video comes out in Brazilian Portuguese and in American English. The screens are the
product's own components filled with made-up data, never a customer's. The product's brand kit
decides the look, and a faint logo of the product sits on each frame.

A video may play up how it feels to use the product, never the facts. Every number on screen traces
back to a source, and a price appears only when the product's owner has set one.

LoopReel only makes videos about a software product. Vlogs, a talking avatar without the product on
screen and generated images in place of the real screens are out of scope.

## Status

Early. This repository holds the LoopZero app the product grows in. The video engine that LoopReel
is built around runs today inside [LoopGTM](https://github.com/getloopscale/loopgtm), where it makes
the launch films for LoopScale products, and moves here next.

## Getting started

```bash
npm install
cp .env.example .env    # then set one provider key, see below
npm run dev
```

The agent needs one model provider key in `.env`: `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY` or
`OPENAI_API_KEY`. The first segment of the model id in `src/server/agents/chat.ts` picks the
provider, so `openrouter/openai/gpt-4o-mini` needs `OPENROUTER_API_KEY` even when other keys are
set.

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
