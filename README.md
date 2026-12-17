# LoopReel

LoopReel is an agentic app that makes product videos: demos, shorts for the feeds and launch films.
You describe the product and what the video should sell; a team of agents writes the script, records
the voice-over, renders the screens and cuts the film, then checks it before you see it.

It is built with [LoopZero](https://github.com/getloopscale/loopzero) and is part of
[LoopScale](https://getloopscale.com).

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
