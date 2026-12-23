# LoopReel

Context for coding agents working **on this repository**: Cursor, Copilot, Claude Code and
LoopZero itself all read this file. It sits at the root and is discovered from any subdirectory, so
it is the right place for what someone needs to know before changing code here.

> **Not the same file as `.loopzero/LOOPZERO.md`.** This one describes the codebase, for agents that
> write it. That one describes your product, for the agent that talks to your users. Two audiences,
> two files; see the table at the bottom.

## Commands

| What                 | Command                                 |
| -------------------- | --------------------------------------- |
| Run in development   | `npm run dev`                           |
| Build for production | `npm run build`                         |
| Serve the build      | `npm start`                             |
| Tests                | `npm test`                              |
| Types                | `npm run typecheck`                     |
| Lint / format        | `npm run lint` · `npm run format:check` |

Run `typecheck` and `test` before proposing a change is finished. `format:check` runs in the same
suite, so a formatting slip fails the build rather than surfacing in review.

## Layout

```
packages/           engines that know nothing of the studio, each an npm workspace
  render/           @loopreel/render: a film page to stills and a 60 fps MP4
src/app/            frontend, the only half that reaches a browser
src/server/         backend, never leaves the machine
  agents/           the chat agent, its tools, prompts, skills and hooks
  routes/ jobs/ crons/   thin entry points: HTTP, queued jobs, schedules
  production/       the workflow of a video and the wiring of every stage; bots read only state.ts
  studio/           the bots, one folder per craft
    team/           what every bot shares: the model, the story method, the team brief
    director/       the creative director who judges each gate, and the film's mechanical floor
    author/         the film author, who writes the whole film as one page
    composer/       the score (ACE-Step on Modal, ElevenLabs music)
    sound/          the sound effects at the page's cues
    narrator/       the narration and its track
  methods/storyboard/   the older storyboard crew and its HyperFrames renderer
  platform/         Modal, the spend ledger and where each video's files are kept
src/shared/         contracts both sides import
.loopzero/          agent context read at runtime (no rebuild)
```

The paths are declared in `loopzero.config.ts`. Move them there if you move them at all: the framework
reads that file, not a convention.

## Conventions

- **An agent is a file.** `src/server/agents/chat.ts` is served at `POST /api/agents/chat`. Adding
  a second agent means adding a second file, not registering anything.
- **Sub-folders under `agents/` are semantic, not routes.** `tools/`, `skills/`, `prompts/` and
  `hooks/` are skipped by the route scanner, so `tools/weather.ts` never becomes an endpoint.
- **Validate at the boundary.** A route validates input with Zod once, then trusts it.
- **Side effects get a human.** A tool that touches the real world is gated with `.approval(...)`
  in `chat.ts`, not with a check buried inside the tool.

## The two context files

|          | `AGENTS.md` (this file)                     | `.loopzero/LOOPZERO.md`             |
| -------- | ------------------------------------------- | ----------------------------------- |
| Audience | agents that **write** this code             | the agent your **users** talk to    |
| Content  | commands, layout, conventions               | product facts, domain vocabulary    |
| Read by  | many tools (root, walks up to the git root) | LoopZero only, this directory       |
| Priority | 10, anything else can override it           | 60, the strongest file-layer source |

Because `LOOPZERO.md` wins conflicts, keep facts there and preferences here.
