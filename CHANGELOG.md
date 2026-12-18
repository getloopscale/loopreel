# Changelog

All notable changes to this project are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- A video is made to the end: the narrator voices each line in Brazilian Portuguese and English with ElevenLabs (`ELEVENLABS_API_KEY`, voice `LOOPREEL_VOICE_ID`), the motion designer animates one scene per chapter, and each language is rendered to `<product>-<language>.mp4` with the voice mixed to -16 LUFS (#8)
- The storyboard gate shows a contact sheet per language, one still per chapter, and the film gate a frame of each chapter of the delivered films; under the autopilot the creative director judges both on the pictures (#8)
- `GET /api/videos/:id/material` returns what a reviewer judges, from the brief to the delivered films, with a URL for each picture, voice line and film (#8)
- `GET /api/videos/:id/files/<file>` serves a video's stills, objects, voice lines and films (#8)
- A video's art direction is real: the art director picks a dark or light background, plans one shot per beat of the script with its transition and focus, and names up to two physical objects, each designed and rendered once and kept with the video's files as `object-<name>.png` (in `LOOPREEL_VIDEO_DIR`, default `.data/videos`) (#7)
- The art director designs a scene object from what the object must show, and `npm run design:object -- "<product>" "<object>" <out.png>` designs and renders one; a design that does not stand on the floor or fill the frame goes back to the bot with the reason (#6)
- The studio bots remember: with `LOOPMEM_URL` and `LOOPMEM_API_KEY` set, each bot reads its own instructions and notes before every run, and the notes of an owner's review are kept for the bots whose work the gate judged (#6)
- Paid providers have a monthly cap each, 20 USD for Modal and 20 USD for ElevenLabs unless `LOOPREEL_MODAL_CAP_USD` or `LOOPREEL_ELEVENLABS_CAP_USD` say otherwise; a call reserves its worst case before it runs and records what it cost after, in the Postgres database at `DATABASE_URL`, without which LoopReel refuses to spend (#6)
- `npm run render:object -- <object.json> <out.png>` renders a physical object for a scene in Blender 4.3.2, on a Modal sandbox with no network that ends with the render (#5)

### Changed

- ElevenLabs narration counts against the 20 USD monthly cap, reserved before each line is spoken; `ELEVENLABS_BASE_URL` points it at another endpoint (#8)
- The scriptwriter and the story method no longer put people on screen, since the film draws none: a person in the story is shown through what they type, read or click (#7)

## [0.1.0] - 2026-12-18

### Added

- `POST /api/videos` orders a demo, launch film, tutorial or short and answers with the video id (#1)
- `GET /api/videos/:id` says whether a video is working, failed, waiting at a gate, approved or rejected (#1)
- `POST /api/videos/:id/reviews` approves a gate, rejects the video or sends the stage back with notes, up to three times before the owner decides (#1)
- The LoopScale look: dark theme by default, the brand's `DESIGN.md`, and a one-line message box with suggestions listed under it (#1)
- `POST /api/videos` accepts an `Idempotency-Key` header, so a retried order returns the same video instead of making a second one (#1)
- A studio team of ten bots, where the creative director decides every gate while the autopilot is on; an order sends `autopilot: false` to review every gate itself (#1)
- The strategist writes a real brief and the scriptwriter a real script, with the voice-over in Brazilian Portuguese and English; a claim the order does not back is kept out of the film (#1)
- `POST /api/videos/:id/retry` tries a failed video again from the last step that finished; a video that fails stays failed until then, with no automatic retry behind it (#2)
- `npm run login:chatgpt` logs the bots in to a ChatGPT subscription, kept apart from other apps' logins (#1)
