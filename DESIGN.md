---
version: alpha
name: LoopScale
description: Visual identity for LoopScale, the platform for building and running AI agents. Soft ink, bone, paper and one lime accent.
colors:
  primary: "#C4E34F"
  on-primary: "#111415"
  surface: "#111415"
  surface-raised: "#181C1D"
  outline: "#2A3032"
  on-surface: "#E7E6E0"
  on-surface-muted: "#9BA29F"
  success: "#5DB98A"
  warning: "#E6C84F"
  error: "#E8705F"
  info: "#7FA8D9"
  light-surface: "#F4F3EF"
  light-surface-raised: "#FBFAF7"
  light-outline: "#DCDAD3"
  light-on-surface: "#16191A"
  light-on-surface-muted: "#5A615F"
  light-primary-text: "#556B00"
  light-primary-mark: "#688508"
  light-success: "#1F7A4F"
  light-warning: "#7A6200"
  light-error: "#B3372A"
  light-info: "#2C5E99"
typography:
  display: { fontFamily: Hanken Grotesk, fontSize: 46px, fontWeight: 600, lineHeight: 1.1, letterSpacing: -0.025em }
  headline: { fontFamily: Hanken Grotesk, fontSize: 26px, fontWeight: 600, lineHeight: 1.2, letterSpacing: -0.02em }
  title: { fontFamily: Hanken Grotesk, fontSize: 15px, fontWeight: 600, lineHeight: 1.3 }
  body: { fontFamily: Hanken Grotesk, fontSize: 16px, fontWeight: 400, lineHeight: 1.6 }
  caption: { fontFamily: Hanken Grotesk, fontSize: 13.5px, fontWeight: 400, lineHeight: 1.5 }
  code: { fontFamily: JetBrains Mono, fontSize: 13px, fontWeight: 400, lineHeight: 1.7 }
  label: { fontFamily: JetBrains Mono, fontSize: 11.5px, fontWeight: 500, lineHeight: 1, letterSpacing: 0.09em }
rounded:
  sm: 4px
  md: 7px
  lg: 10px
  full: 999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 44px
  section: 72px
components:
  button-primary: { backgroundColor: "{colors.on-surface}", textColor: "{colors.surface}", typography: "{typography.title}", rounded: "{rounded.md}", padding: 10px 14px }
  button-accent: { backgroundColor: "{colors.primary}", textColor: "{colors.on-primary}", typography: "{typography.title}", rounded: "{rounded.md}", padding: 10px 14px }
  button-ghost: { backgroundColor: "{colors.surface}", textColor: "{colors.on-surface}", typography: "{typography.title}", rounded: "{rounded.md}", padding: 10px 14px }
  panel: { backgroundColor: "{colors.surface-raised}", textColor: "{colors.on-surface}", rounded: "{rounded.lg}", padding: 16px }
  panel-muted-text: { backgroundColor: "{colors.surface-raised}", textColor: "{colors.on-surface-muted}", rounded: "{rounded.lg}", padding: 16px }
  terminal: { backgroundColor: "{colors.surface}", textColor: "{colors.on-surface}", typography: "{typography.code}", rounded: "{rounded.lg}", padding: 20px }
  link: { backgroundColor: "{colors.surface}", textColor: "{colors.primary}" }
  status-pill-success: { backgroundColor: "{colors.surface-raised}", textColor: "{colors.success}", typography: "{typography.code}", rounded: "{rounded.full}", padding: 5px 8px }
  status-pill-warning: { backgroundColor: "{colors.surface-raised}", textColor: "{colors.warning}", typography: "{typography.code}", rounded: "{rounded.full}", padding: 5px 8px }
  status-pill-error: { backgroundColor: "{colors.surface-raised}", textColor: "{colors.error}", typography: "{typography.code}", rounded: "{rounded.full}", padding: 5px 8px }
  status-pill-info: { backgroundColor: "{colors.surface-raised}", textColor: "{colors.info}", typography: "{typography.code}", rounded: "{rounded.full}", padding: 5px 8px }
  button-primary-light: { backgroundColor: "{colors.light-on-surface}", textColor: "{colors.light-surface}", typography: "{typography.title}", rounded: "{rounded.md}", padding: 10px 14px }
  panel-light: { backgroundColor: "{colors.light-surface-raised}", textColor: "{colors.light-on-surface}", rounded: "{rounded.lg}", padding: 16px }
  panel-light-muted-text: { backgroundColor: "{colors.light-surface}", textColor: "{colors.light-on-surface-muted}", rounded: "{rounded.lg}", padding: 16px }
  link-light: { backgroundColor: "{colors.light-surface}", textColor: "{colors.light-primary-text}" }
  status-pill-success-light: { backgroundColor: "{colors.light-surface}", textColor: "{colors.light-success}", typography: "{typography.code}", rounded: "{rounded.full}", padding: 5px 8px }
  status-pill-warning-light: { backgroundColor: "{colors.light-surface}", textColor: "{colors.light-warning}", typography: "{typography.code}", rounded: "{rounded.full}", padding: 5px 8px }
  status-pill-error-light: { backgroundColor: "{colors.light-surface}", textColor: "{colors.light-error}", typography: "{typography.code}", rounded: "{rounded.full}", padding: 5px 8px }
  status-pill-info-light: { backgroundColor: "{colors.light-surface}", textColor: "{colors.light-info}", typography: "{typography.code}", rounded: "{rounded.full}", padding: 5px 8px }
---

# LoopScale design system

## Overview

LoopScale is infrastructure that developers look at all day, so the interface reads like a well
set terminal: quiet neutrals, one accent, dense but calm. The reference points are editor themes
and the restraint of financial software. Dark is the default theme and light is a full peer.

The tokens above are the normative values. Copy them from `tokens/tokens.css` or reference them by name.
A hex value typed by hand in a component is a bug.

## Colors

- **Ink (`surface`, #111415)** is the dark background. It is a near-black with a slight green
  bias. Pure `#000000` is not used.
- **Bone (`on-surface`, #E7E6E0)** is text on ink, at 14.8:1. Pure `#FFFFFF` text is not used,
  because white on black produces halation in long reading sessions.
- **Lime (`primary`, #C4E34F)** is the only brand color, at 12.7:1 on ink. It marks the logo dot,
  links, focus rings and at most one highlighted action per screen.
- **Paper (`light-surface`, #F4F3EF)** is the light background, with `light-on-surface` text at
  15.9:1.
- On paper, lime has no contrast as text (below 2:1). Links and accent text use
  `light-primary-text` (5.4:1). The logo dot and large icons use `light-primary-mark` (3.8:1).
  Lime itself appears on paper only as a fill with ink text on top.
- `success`, `warning`, `error` and `info` carry state and nothing else. Lime sits between
  warning yellow and success green in hue, so a status always has a text label next to its color.

Every text pair meets WCAG AA (4.5:1). Check a new pair before adding it.

## Typography

- **Hanken Grotesk** sets interface text, headings and the logotype: weight 600 for headings,
  400 for body. Load it from Google Fonts with the fallback
  `ui-sans-serif, system-ui, 'Segoe UI', sans-serif`.
- **JetBrains Mono** sets code, terminal output, numbers in tables and small uppercase labels.
  Fallback: `ui-monospace, 'SF Mono', Menlo, monospace`.
- Headings use negative tracking (`-0.02em` to `-0.025em`). Uppercase labels use `0.09em`.
- Running text stays near 66 characters per line. Numbers in columns use
  `font-variant-numeric: tabular-nums`.
- Inter, Roboto, Arial and Space Grotesk are not part of this system.

## Layout

- Spacing follows the 4px scale in `spacing`. Lay out sibling groups with flex or grid and `gap`.
- One content column, left aligned, up to 1040px wide. Sections are separated by 72px, a 1px
  `outline` rule and a mono label.
- Side gutter of at least 16px at every width. Rows wrap or stack at phone width (about 400px).
  Only tables, code and diagrams may scroll sideways, each inside its own scroll container.

## Elevation & Depth

Surfaces are flat. Depth comes from two background steps (`surface`, `surface-raised`) and a 1px
`outline` border. Shadows, glows and gradient backgrounds are not used.

## Shapes

- `md` (7px) for buttons and inputs, `lg` (10px) for panels and terminals, `full` for status
  pills, `sm` (4px) for chips and color swatches.
- The logo mark is two semicircular arcs of radius 8 and 12 around a dot, drawn on a 32 unit grid
  with a 4 unit stroke and butt caps. The dot is the only part that takes the brand color.
- Keep clear space around the logo of at least three dot diameters. Minimum mark size is 16px.
- Use the files in this folder. Do not redraw, rotate, outline or recolor the mark.

## Motion

Motion confirms an action and never decorates. Transitions run 120ms to 200ms with `ease-out`, on
color, opacity and transform only. Honor `prefers-reduced-motion` by removing the transition.
Content is fully visible at rest, with no scroll-triggered reveals.

## Voice & Content Strategy

- Sentence case everywhere, including buttons and headings.
- A control says what happens ("Promote", then "Promoted"). An error says what failed and how to
  fix it.
- Name things by what the developer sees (project, deploy, URL, rollback). Internal machinery
  stays out of product copy.

## Components

- **Buttons.** The main button is neutral (`button-primary`: bone on ink, inverted on paper).
  `button-accent` is the lime fill and appears at most once per screen. `button-ghost` has a 1px
  `outline` border.
- **Status pills.** Mono text, a 6px dot and a 1px border in the state color. Always include the
  word ("live", "canary 50%", "build failed").
- **Terminal blocks.** Always ink, in both themes, with bone text. Muted text for timings, lime
  for progress values, success green for the final state.
- **Tables.** Mono uppercase header labels, 1px `outline` row dividers, right aligned numbers.
- **Focus.** A 2px ring in the accent color with a 2px offset on every interactive element.

## Do's and Don'ts

- Do let the neutrals carry the screen. Lime should cover a small fraction of any view.
- Do verify UI work with a screenshot in both themes before calling it done.
- Do run `npx @google/design.md lint DESIGN.md` after editing this file.
- Don't use lime for body text on paper, for large background areas, or to signal success.
- Don't add a second accent color, a gradient or a shadow to make a screen feel richer.
- Don't use violet. `#A855F7` belongs to the previous identity and is retired.
- Don't convey state by color alone.
