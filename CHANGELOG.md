# Changelog

All notable changes to this project are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.5.1] - 2026-12-29

### Changed

- Text fields, text areas and selects have a softer border. The focus ring and the red border of an invalid field are the same as before.

## [0.5.0] - 2026-12-28

### Changed

- LoopReel runs on `loopzero` 0.22.5, `loopzero-agents` 0.18.0, `loopzero-team` 0.2.0 and `loopzero-sdk` 0.26.1. A tool result over 80,000 characters is saved to disk and the bot reads it in parts, where it used to go whole into the model's context.
- On SIGTERM, `npm start` lets the chat replies in progress finish before it exits, for up to 30 seconds.

### Fixed

- A tab left open during a deploy moves to the new version by itself. It used to show "Something went wrong" until the page was reloaded.
- A chat reply interrupted by a crash of `npm start` is completed after the server starts again.

## [0.4.4] - 2026-12-28

### Changed

- The box around a video follows the theme in place of plain black.

## [0.4.3] - 2026-12-28

### Added

- `renderAuthoredFilm` takes `supersample: 2`, which draws every frame at twice the size and scales it back down, so text under a slow camera move wobbles half as much, for about four times the capture time. The delivered film is drawn this way; stills and previews are not (#65)

### Changed

- The screens use `loopzero-ui` 0.17: panels, fields and buttons share one outline color, one corner per role and one inner spacing. A failed step shows a circled X.

### Fixed

- Text in a film is drawn from its outlines without hinting, so its letters keep one shape while the camera zooms slowly (#65)

## [0.4.2] - 2026-12-28

### Changed

- The selects, the review checkbox, the times of a comment and the delete button of the sidebar are the ones of `loopzero-ui` 0.15, with its colors, focus ring and size.

## [0.4.1] - 2026-12-27

### Changed

- The screens use `loopzero-ui` 0.14: cards, tags and messages are neutral, and the brand color marks what is selected or running. Space separates the details of an item, in place of a middle dot.

## [0.4.0] - 2026-12-27

### Added

- The film author can draw up to four images at a time with Qwen-Image (Apache-2.0) on a Modal H100 with no network, three times per film: an illustration, a rendered object, a texture or a ground, saved as `art/<id>.webp` in its folder and shown to it. Product screens, UI, logos and words stay in HTML (#56)

### Changed

- The screens use `loopzero-ui` 0.13: labels are set in the mono font, and the sparkle icon no longer stands for a model or an agent in the shared components.

## [0.3.0] - 2026-12-24

### Added

- A revision can carry a lesson, the rule its notes enforce in one sentence; the studio keeps the 20 newest in `.data/studio/lessons.json` and gives each to the specialists of its gate on later films (#52)
- The scriptwriter weighs three storylines for the promise and writes the script for the one it chooses; the creative director sees all three and can send the script back for another (#51)
- The film kit's `camera` keeps the target of a dive on its pixel while the zoom changes, and the kit adds motion in seconds (`settle`, `carry`, `spring`, `steps`, `drift`) and `hash` and `noise` for particles that seek (#49)
- Each film with sound effects is also delivered without its score, every effect as loud as in the mixed film, for an editor or a platform that lays its own music; the video page offers it as "Download without music" (#48)
- The film author's check names a second `success` cue and any cue in the closing hold, so the result sound plays once and the ending carries the score alone (#47)
- The film author's check draws the page ten times a second and names each stretch of 15 frames or more where nothing moves, with the floor's own threshold and rule, so the author fixes a hold before the film is rendered. The floor's message asks for about 30 px a second of movement on a flat surface (#46)
- A film is cut to a tempo it declares in `window.FILM.bpm`, 96 to 132. The score is composed at it and fitted so a beat falls on every multiple of 60 / BPM seconds: measured, stretched by at most 6 % and cut at its start. The author's check asks every film for a tempo and names a whoosh, pop or success more than 1.5 frames off its beat (#44)
- The finishing stage names every stretch of 15 frames or more where nothing moves, except the closing hold of 15 % of the film, 3 s at most. It replaces the 1.5 s rule (#39)
- The finishing stage names a frame of a delivered film that shows or moves something for that frame alone, while the frames around it hold still. `framePops` in `@loopreel/render` lists those frames (#37)
- The finishing stage finds each instant the whole picture of a delivered film jumps at once and names the ones with no sound cue within 0.05 s. `sceneJumps` in `@loopreel/render` lists those instants (#34)
- The finishing stage decodes each delivered film in full and names a decode error, or a frame count off from its length at 60 fps, which a lost or doubled render segment leaves. `measureAuthoredFilm` in `@loopreel/render` reports `frames` and `decodeErrors` (#33)
- The film author's check names a story line under 2.6 % of the frame's short side, 28 px on a 1080 frame, so every line still reads on a phone (#32)
- The film author's check measures how each story line stands out from the pixels really behind it: once per line, in the middle of its time on screen, the median WCAG contrast must reach 3:1 for a line 40 px tall or more and 4.5:1 below, and its darkest 15 % must reach 85 % of that. `@loopreel/render` can capture one region of a frame (#31)
- The film author's check names a story line that leaves the screen before it can be read: from its first word, a line needs three quarters of 0.5 s plus 0.3 s a word, a line of one or two words 0.4 s, and the film's last line 2 s. The author's craft asks for the full time. Carousels, which are stills, are exempt (#30)

### Changed

- The creative director fails a script or a film that would still make sense with a rival's name in place of the product's (#50)
- The studio runs on `loopzero-ui` 0.12: menus, dialogs and fields show a visible keyboard focus and meet AA contrast (#53)

### Fixed

- Under the autopilot, a film that fails the floor goes back to its author with the measured problems as the revision notes, instead of waiting for the owner. The owner still decides when the autopilot is off and on the review after the last revision (#45)
- The finishing stage names a hold that one changed frame breaks in two as one stretch where nothing moves, instead of two (#45)
- Each sound effect lands on its cue: an impact such as a pop or a whoosh is loudest on the cue instead of up to 181 ms after it, and a sound that runs on starts there. Each effect is set 7 dB over the score heard with it, the result sound 12 dB, instead of at its own level, which left effects from 22 dB under to 33 dB over the music (#43)
- A video no longer fails when the film author works past 30 minutes: the stretch a job may run between two gates now covers the author's 150 minutes and 30 more for the stills or the render (#42)
- The film author is told which frames the creative director judges, the middle of each beat at the storyboard and four frames per beat at the film, and to finish each beat's action in its first half; its stillness rule now matches the finishing stage's 15 frames (#41)
- The creative director sees four frames of each beat of an authored film, across the join into it, as the film gate's criteria describe, instead of one still (#40)
- `@loopreel/render` reads the frame means ffmpeg prints in exponent form, such as `1.73611e-05`, as the small numbers they are, so a hold no longer counts as movement or as a one-frame pop (#38)
- The film author's seek check draws eight instants spread over the film backwards and then forwards, so a page whose picture depends on a stretch drawn earlier no longer passes (#36)
- Every page `@loopreel/render` opens draws the same picture for an instant: `Math.random` gives one fixed sequence and `Date` stands at one instant, so a page that uses either at load no longer jumps where the segments of a parallel render meet (#35)

## [0.2.0] - 2026-12-23

### Added

- The film author can give a moment a background texture: `Film.texture` draws film grain, dots, lines, a grid, or a quiet repeat of the product's symbol, capped in strength and kept large. `Film.clearAround` cuts clear space around a logo or a line, following it as it moves. A flat ground stays the default, and the author's check names text under 40 px on a texture, and any text on the symbol's pattern, without a solid panel or clear space (#26)
- A new kind of piece, the image carousel: 5 to 10 still slides in 4:5 (portrait) or 1:1 (square), written by the film author with the product's brand and delivered in each language as one PNG per slide and one PDF. The order form offers it, the video page shows its slides and the PDF to download, and a carousel is never narrated and has no score (#25)
- A film page can declare its size in `window.FILM { width, height }`: 1920x1080 (the default), 1080x1920, 1080x1350 or 1080x1080. The renderer, its stills and the author's checks draw and measure the page at that size, and a size no format uses is refused (#25)
- `LOOPREEL_COMPOSER` picks the model that composes each score: `ace-step` on Modal by default, or `elevenlabs` for ElevenLabs music; an unknown value fails naming the two it can be (#21)
- A film made by the film author can sound like its product working: the page declares a sound cue at each action on screen (click, keystrokes, notification, whoosh, a card landing, a switch, success, a mascot's wave), the author's check names a cue it cannot play and a film with fewer than 6 cues, and the film stage plays each sound at its instant over the score before the loudness pass (#18)
- An order can have its film made by the film author: after the script is approved, the author writes the whole film as one page in words on screen, a still of each beat goes to the storyboard gate, and the film stage renders both languages, scores them with ACE-Step, mixes them and checks overlapping lines, small text, the product's share of the screen, still time, black frames and loudness before the film gate. The order form's "Made by" choice picks it; the storyboard crew stays the default (#16)
- Open a film's review frames and select a timestamp to inspect that moment in the player (#13)

- A scene can scroll a list of a product screen on camera: the screen builder marks the list, drawing a screen also draws all its rows to a still of their own, and the rows move up inside the list until the row the shot needs rests near its top, while the header and the rest of the screen hold still, in each language (#10)
- A scene can edit a field of a product screen on camera: the field's text shows selected, then the new text is typed in its place in the type, size and colours the screen measured for that field, wrapping inside it, in each language. Drawing a screen now records how each named element sets its text (#10)
- A camera move can name the screen elements a shot must show and how close it comes (medium, close or detail). The engine works out the zoom and the centre that keep those elements whole inside a clear margin, separately for the English and the Portuguese screens, and sends back a move that names an element the scene does not place (#10)
- An order chooses how the film tells its story and where it plays. With no narrator, the script is written as words to read, the film sets them on screen and holds each line long enough to be read, and the sound is the score alone. The format is landscape 16:9 for YouTube, a site or a demo, or vertical 9:16 for Shorts, Reels and TikTok, where the screens are built as the phone app; a short is vertical unless the order says otherwise (#10)
- A screen can sit in a window, a browser with its address, a desktop app or a terminal, with its bar above the screen and a soft shadow on the stage. The screen's box is centred with room for the bar, so the stage shows around it; a wide film lays a screen out as a 1280 px desktop app, a vertical one as a 390 px phone app (#10)
- Each film takes its product's look: the art director picks the accent colour, an optional tint and the stage texture (plain, grain, paper, waves or grid) from the request, and the film derives every colour from them, keeping the accent readable on dark and light stages; screens are drawn in the same colours (#10)
- A score under every film: the art director writes one prompt for the music (genre, tempo, instruments, arc), ElevenLabs' music model composes it once per video at the film's length under the ElevenLabs cap (`ELEVENLABS_USD_PER_MUSIC_MINUTE`, default 0.15), and the narration is laid over it with LoopZero's narration mix, the music ducked under each line and faded where a film ends first (#10)
- A Videos page lists every video ordered, newest first, orders a new one, and shows each video's state with its brief, script, art direction, narration, storyboard and films, where the owner approves, revises or rejects the gate it waits at; `GET /api/videos` returns the list (#9)
- The creative director judges each gate by its own criteria, in three tiers, and while the film does not work at all (no product on screen, unreadable, a claim without backing) its notes are about that only, not about finish (#9)
- A bot that ends its turn without submitting its work fails with what it said instead, so a failed stage shows why (#9)
- `LOOPREEL_PROVIDER_MODULES` loads model providers from ES modules kept outside the repository, given as absolute paths, so an owner can run the bots on a provider of their own without changing the app; a module that does not export a provider fails with `LocalProviderError` (#10)
- The creative director judges the delivered film's motion: each shot reaches the film gate as four frames in one picture (just in, a third, two thirds, where it settles), with criteria for a shot whose state never changes (#10)
- A scene can move a camera over everything in it: up to four eased moves to a zoom of 1 to 2.5 centred on a point, held inside the frame's edges, so what is typed or pointed at on a screen stays on its element while the viewer is brought close; the chapter's still waits for the camera to settle and the layout check measures the scene as if wide (#10)
- Words that stand alone in the frame, such as a title card or the closing line, can be set in Source Serif 4 (SIL Open Font License, shipped with its licence beside it), and the motion designer is asked to use it for them (#10)
- The screen builder rebuilds the product's screens as markup with made-up data, draws each in English and Portuguese in a page that runs no script and reaches no network, and tells the motion designer where every named element lands, so the film shows real-looking screens instead of panels with labels (#10)
- The film review measures each delivered film against a mechanical floor: black frames, nothing moving for more than 6 s, the narrated track's loudness and true peak, and whether the product is on screen at least 70% of the time; what fails reaches the creative director as named problems (#10)
- The layout check sees what the camera shows: a text the frame cuts, and a screen cut on one side while room is left on the other; text on a rebuilt screen must be at least 22 px (#10)
- The storyboard is measured on screen before anyone reviews it: texts on top of each other or past the margin, a product screen too small to read and words lost in an empty frame come back to the motion designer with the exact problem, up to twice, and each still says whether it shows the product (#10)
- The motion designer's scenes are refused when they set text too small to read: under 32 px in a wide film, under 44 px in a vertical one (#9)
- A video is made to the end: the narrator voices each line in Brazilian Portuguese and English with ElevenLabs (`ELEVENLABS_API_KEY`, voice `LOOPREEL_VOICE_ID`), the motion designer animates one scene per chapter, and each language is rendered to `<product>-<language>.mp4` with the voice mixed to -16 LUFS (#8)
- The storyboard gate shows a contact sheet per language, one still per chapter, and the film gate a frame of each chapter of the delivered films; under the autopilot the creative director judges both on the pictures (#8)
- `GET /api/videos/:id/material` returns what a reviewer judges, from the brief to the delivered films, with a URL for each picture, voice line and film (#8)
- `GET /api/videos/:id/files/<file>` serves a video's stills, objects, voice lines and films (#8)
- A video's art direction is real: the art director picks a dark or light background, plans one shot per beat of the script with its transition and focus, and names up to two physical objects, each designed and rendered once and kept with the video's files as `object-<name>.png` (in `LOOPREEL_VIDEO_DIR`, default `.data/videos`) (#7)
- The art director designs a scene object from what the object must show; a design that does not stand on the floor or fill the frame goes back to the bot with the reason (#6)
- The studio bots remember: with `LOOPMEM_URL` and `LOOPMEM_API_KEY` set, each bot reads its own instructions and notes before every run, and the notes of an owner's review are kept for the bots whose work the gate judged (#6)
- Paid providers have a monthly cap each, 20 USD for Modal and 20 USD for ElevenLabs unless `LOOPREEL_MODAL_CAP_USD` or `LOOPREEL_ELEVENLABS_CAP_USD` say otherwise; a call reserves its worst case before it runs and records what it cost after, in the Postgres database at `DATABASE_URL`, without which LoopReel refuses to spend (#6)
- A physical object for a scene is rendered in Blender 4.3.2, on a Modal sandbox with no network that ends with the render (#5)

### Changed

- The studio renders an authored film's pictures in a Modal sandbox of 8 cores instead of on the machine that runs it. The sandbox has no network and gets only the render package and the film's folder; the mix, the measures and the review frames stay local. `@loopreel/render` gains a command line entry, `src/cli.ts` (#27)
- A sound designer bot writes the brief each score is composed from, out of the film's beats and the author's note on where the film turns. A brief that asks for a warm, soft or quiet track, or sets no tempo from 96 to 132 BPM, goes back to it. The screen of ACE-Step candidates now refuses a dark track (spectral centroid under 2000 Hz) or one that swells from a quiet opening (loudness range over 9 LU), and keeps the brightest track that passes instead of the one that builds the most (#23)
- The film renderer draws motion blur in the browser and captures each frame once: every element that moves within a frame gets a filter that lays copies of it along its path, so a 45 s film renders in about a minute instead of five to six on 8 cores. The shutter is open half a frame by default (`motionBlur: { shutterAngle }`, or `false` for none), the render uses one browser per core up to 16, and it reports the frames, captures and blur filters it drew. The `samples` option is gone (#22)
- Each film's score is composed by ACE-Step 1.5, an MIT music model, on a Modal GPU sandbox with no network while it generates, in place of ElevenLabs Music. Four tracks are made per film; any that is clipped or does not build from its opening is set aside, the one that builds most is kept, and the GPU time is booked under the Modal cap (#15)
- If a delivery check fails, the film waits for your decision even with autopilot on (#13)

- A film reuses a score already composed for its product when one is close to its length, at most 5% shorter, which the sound stage stretches to the film, or up to 30% longer, which it trims, kept in `_scores` among the videos, instead of paying for new music on every order, also when a storyboard revision rewrites the music prompt (#10)
- A close-up moves in only until the panel the words named fills the frame, whole, and the creative director judges such a close-up as framing rather than clipping (#10)
- A film with no narrator holds each line 1.5 s past its reading for a close-up: the words leave and the camera moves in on the element they named, and the gate gets a still of the words before they leave besides the close-up (#10)
- The strategist, the scriptwriter and the motion designer now work from the criteria the creative director judges their gate by, so a script is written to the bar it is judged against rather than learning it one round at a time (#10)
- `npm run login:chatgpt` signs in with LoopZero's `loopzero auth login openai` and keeps the credential where it was, in `~/.loopreel` or `LOOPZERO_AUTH_HOME`; it refuses to replace a credential already stored unless given `-- --force`
- Product screens are laid out at the size of a desktop app, 1440 css px across, and built as dense as the real product (its frame, tables of 6 to 12 rows, side panels); text on a screen may go down to 12 css px, and a line in the film is judged by the size it shows with the camera in close (#10)
- loopzero 0.14.0 and loopzero-agents 0.10.0: build output and agent session transcripts now live outside the project, and a failed bot run reports its real error (#10)
- loopzero-sdk 0.15.0, which signs the ChatGPT subscription in again by itself when its token is revoked early, with loopzero-memory-loopmem 0.2.12, loopzero-sandbox-modal 0.2.3 and loopzero-storage-postgres 0.8.1 (#10)
- The bots write and draw to the bar of Anthropic's launch films: one case followed from the input to a visible result, a working screen of the product in most of a launch or demo, a word budget per second of film, framing built around the one picture that proves the promise, and interface motion that changes state in place (#9)
- ElevenLabs narration counts against the 20 USD monthly cap, reserved before each line is spoken; `ELEVENLABS_BASE_URL` points it at another endpoint (#8)
- The scriptwriter and the story method no longer put people on screen, since the film draws none: a person in the story is shown through what they type, read or click (#7)

### Fixed

- The renderer draws images a page carries inline as `data:` URLs instead of blocking them as requests outside the film's folder (#26)
- Films open on a composed frame instead of fading from black, so a player that previews the first frame shows the film rather than a black box. The author's check names a film whose first frame is blank, before the film is rendered and again at the film gate (#24)
- Fast moving text no longer shows as separate offset copies: copies of a moving element sit at most 1.5 px apart, and longer streaks are softened along their direction. A line pushed by a new one, a text that grows as it is typed and the shapes inside a zooming camera stay sharp (#17)
- A film whose sound effects are loud next to a quiet score no longer fails the film stage: the mix sets its gain from the score and the effects together, not from the score alone (#19)
- Fast moving text in a film made by the film author is no longer drawn as stacked copies of itself: the renderer shortens the motion blur where text moves fast, so its samples land at most 1.5 px apart, and keeps the full blur for still and slow text (#17)
- A zoom keeps a fixed point steady, and the camera waits for field edits and scrolling to finish before it drifts (#13)
- Review frames follow playback order and include the settled view of each chapter in both languages (#13)
- Product time now counts visible frames in the composition. Extra storyboard stills, decorative panels and assets marked as title cards no longer add time (#13)

- A product's kept score is reused for a film up to a third longer than it, played again from its start with a crossfade to cover the rest; a 48 s film asked for new music with the credits run out, and the whole video failed (#10)
- A camera move in the Portuguese film keeps the shot of the English one: its centre moves only as far as the element it sits in moves, instead of sliding along a translated sentence that grows, which cut the start of an edited field out of a close-up (#10)
- The stills a gate judges are drawn at the film's own size; at half of it, the creative director misread small screen text and sent back storyboards for words it saw run together that were spaced on screen (#10)
- The still of a scrolling list paints the rows below the bottom of the screen; every box around the list clipped them at the screen's height, so the film scrolled into a blank list (#10)
- An edited field leaves the screen on the frame its screen swaps to the next state, so the typed line and the new still never show the same sentence twice (#10)
- The layout check measures the text typed into an edited field and sends the motion designer an edit that runs past its field, before the creative director sees it (#10)
- A film with music alone reaches the -16 LUFS it is mastered to. A score whose peaks sit far over its loudness lost part of the master gain to the limiter and came out near -18.5 LUFS; the master now measures and aims its gain until it lands within 0.3 LU (#10)
- A screen that changes state swaps to the next still on one frame instead of rising in over the old one, and a panel laid over a product screen to hide or reveal part of it goes back to the motion designer, so the film never shows two states of the screen at once (#10)
- The creative director reviews a film told in words on screen without its timed narration lines, which read like recorded takes; it kept asking to remove audio that never plays (#10)
- The layout check measures the Portuguese film as well as the English one, and the motion designer fixes a line squeezed, cut or overlapping only in Portuguese before the storyboard is reviewed; a typed or labelled line on a screen element gets the width that element has in Portuguese (#10)
- The Portuguese film aims its cursor, typing, underlines, checks and camera at where the Portuguese screen draws each named element, so a phrase that runs longer in Portuguese is still the one selected and edited; both films used the English positions, and the screens had to hold every element at one size in both languages (#10)
- The creative director decides a gate through a tool that checks its decision, so a reply cut short or missing its outcome goes back to the director to correct; such replies used to hand the gate to the owner and stop the autopilot (#10)
- A film whose score prompt the music model refuses as against its terms gets a score from the prompt the model suggests, or from a plain prompt when it suggests none, instead of failing at the storyboard (#10)
- A film's sound reaches -16 LUFS and stays under -1.5 dBTP once encoded, also with a score that starts loud and fades or hits hard; it was mastered in one pass that left such films near -18 LUFS and AAC pushed their peak over 0 dBTP (#10)
- The delivery check speaks of the sound track rather than the narrated track, since a film with no narrator has a score alone (#10)
- Work sent back to a stage again carries the notes of every earlier round of the same gate, which still hold, so fixing the last note no longer undoes the fix before it (#10)
- The Portuguese film shows the script's approved Portuguese line wherever the English film shows the shot's line, instead of a new translation of it (#10)
- A video whose worker stopped mid stage, as when the server restarts, no longer shows as working for good: the job that gives up on it records it, the video shows as failed and can be tried again, even when its run had not started (#10)
- The contact sheet flags words set large over a screen of the product, which hid the app's header in the first film told in words on screen; in such a film the window is set smaller and lower, with the words above it (#10)
- A shot held to bring the film to the brief's length froze on screen for up to 9 s; once its picture settles, the camera now pushes in slowly to the cut (#10)
- A score the music API refused failed the video only at the film stage, after the storyboard was approved; the score is now composed with the storyboard, at the films' length, and the film reuses it (#10)
- A film came out as long as its voice, 30 s for a 45 s brief, and no stage could lengthen it; the engine now holds the pictures the art director marks (`hold` on a shot) until each film reaches the brief's length, at most 4 s a shot, and the creative director is told that the length and the moment of each still are the engine's, so it stops asking for them (#10)
- Typed text sat on the bottom edge of its field, because the motion designer was told a line's `y` is its baseline while the film sets it as the top; the task now gives the top, and a line typed over a screen outside every named field, taller than its field, or still on screen when the next screen comes in over it is sent back (#10)
- A film sent back at the film gate came back unchanged, because only the render ran again; the motion designer now gets the film notes and rebuilds the scenes before the film is made again (#10)
- The motion designer revised its English scenes looking at the Portuguese ones as its last version (#10)
- In the Portuguese film the cursor could click the wrong button, because elements were placed at their English position; a named element that moves or resizes between the two languages now goes back to the screen builder (#10)
- The product's share of the film is measured on the storyboard, before the render: below 70%, the longest scene of words alone goes back to the motion designer (#10)
- The Portuguese film showed one sentence two ways, typed in one shot and quoted on a screen in another, because the motion designer and the screen builder translated it apart; a text on screen that repeats a screen's words must now use that screen's Portuguese, and a translation that does not is sent back (#10)
- A video waiting at a gate for the creative director stayed waiting forever after a restart, because the decision job lived in an in-memory queue; with `DATABASE_URL` the job queue now lives in Postgres (table `loopreel_jobs`), and every five minutes the `resume-waiting-videos` cron queues again the decision of any video stopped at a gate (#10)
- The still a gate judges was taken while a line was still being typed, because a chapter's mark ignored how long typing and a cursor take; the creative director sent the same storyboard back three times for it (#10)
- A finished film no longer fails its check because its voice track ended up to 70 ms before the picture (#9)
- The art director no longer writes notes to the reviewer where a shot's focus should describe the picture (#9)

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
