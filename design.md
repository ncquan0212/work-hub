# Design: Work Hub

The locked system (Hallmark, redesign of 2026-12-01). Every page of the hub reads this first and shares it. Change it on purpose; the file is the rule.
The tokens and shared components are in `src/core/style.ts`; the page conventions that go with them are in `docs/ui.md`.

## System
- Genre: modern-minimal · shape: app screen (no hero, no fold; tables and lists before cards)
- Theme: Console (by request), two colourways that follow the OS: graphite at night, paper by day
- Axes: dark/grotesk-sans/chromatic-amber (light: the theme's own paper colourway) · posture: restrained

## Meaning of colour
- **Amber** is a person: what waits on the owner, the one primary control of a view, the current place (tab, step), the owner's own message. Never a decoration, never a data series.
- **Cool blue** is an instrument: a reading, a trace, a chart line, a version, a link into data. So the big figure of a page (`.fig`, `.big`), ids and versions (`.measured`, `.tag`), and the links that lead into the data ("Xem", a panel's action link, a crumb) are cool blue, and the Develop lane Claude works in. Never a button.
- Where amber also shows: the label of the current tab, the head of the lane that waits on the owner, and a warm 9% tint on a panel that holds something for the owner (`.needs-you`), beside its edge. Emphasis is colour, not only brightness: a page where the important things are the same white as the rest is wrong.
- **Ok and bad** (green, red) are for status and diffs only, and always come with a word or a glyph. A deviation that is not a failure is amber.
- Three grounds and no more: `--paper` (the page), `--paper-2` (a panel, one step up), `--paper-3` (the deepest: inputs, code, logs, a changed row). Lines are `--rule` and `--rule-2`. No shadow, glow, gradient or blur anywhere.

## Tokens
Hub names kept; the values are Console's. Both modes live in the first two blocks of `style.ts`; contrast is a test (`test/ui.test.ts`).
```css
:root { /* paper, by day */
  --paper: oklch(98% 0.006 85);  --paper-2: oklch(99.5% 0.003 85);  --paper-3: oklch(94.5% 0.010 85);
  --ink: oklch(19% 0.010 60);  --ink-2: oklch(34% 0.012 60);  --muted: oklch(47% 0.012 60);
  --rule: oklch(88% 0.010 85);  --rule-2: oklch(76% 0.012 85);
  --accent: oklch(53% 0.165 66);  --accent-ink: oklch(99% 0.006 85);  --accent-soft: oklch(93.5% 0.05 82);
  --cool: oklch(50% 0.14 250);  --cool-soft: oklch(93% 0.035 250);
  --font: "Hanken Grotesk", system-ui, …;  --mono: "Reddit Mono", ui-monospace, …;
  --radius-card: 10px;  --radius-inner: 6px;  --radius-xs: 4px;  --radius-pill: 4px;  --shadow-card: none;
}
/* graphite, at night: paper oklch(17% 0.008 250), panel 21%, deepest 13.5%, ink 95%, amber oklch(82% 0.15 80), cool oklch(77% 0.12 245) */
```
The spacing scale (4px steps: `--space-3xs` to `--space-2xl`), the type scale (`--text-2xs` to `--text-fig`, ratio about 1.2) and the durations (`--dur-micro`, `--dur-short`) are in `style.ts`.

## Type
- **Hanken Grotesk** (self-hosted, `src/core/fonts`, latin + latin-ext + vietnamese; the CSP allows `font-src 'self'`): headings 500, body 400, labels and buttons 500, `strong` 600 at most. Sentence case everywhere, no tracked capitals, no eyebrows. Its digits are all one width, so figures align in columns without a mono face.
- **Reddit Mono** only for what a system wrote: ids (`#43`, `FAP-148`), build and version strings, times, file paths, code, diffs (`.measured`, `.tag`, `code`, `pre`). Never a label, a heading or a button.
- A figure is `.fig` or `.big` with its unit and its date or period beside it; a number without a unit or a time is nothing.

## Controls
- Primary: amber fill, `--accent-ink` text · 6px · 40px high (44px on touch) · one per view
- Secondary (`.ghost`): 1px `--control` outline (3:1 on the panel; `--rule-2` is only 2.1:1) on `--paper-2`, same radius and height. The way on of a list row (`.alert-go`, "Xem") is an underlined text link, never a button repeated on every row.
- Field: `--paper-3` inside a 1px `--control` line, 6px; focus is an outline that appears at once
- Chip (`.pill`): the label face inside a 1px line at 4px, tinted by meaning (`warn` amber, `info` cool, `ok`, `bad`, `mute`); it carries state only, never a category label

## Surfaces and layout
- A panel is `--paper-2` inside a 1px `--rule`, radius 10px. A panel that holds something for the owner (an alert, a failing source, a task waiting) carries a 2px amber edge (`.needs-you`), the same mark as the Develop lane that waits on the owner; a calm Vận hành section is a quiet ledger without a box. Cells that belong together are one surface divided by 1px seams (`.seam`), not a row of floating cards. No card inside a card.
- Shell: top bar with text tabs (the current one marked by a 2px amber line on the bar's edge), a dock on phones; one container capped at 160rem. Board and rail as in `docs/ui.md`.
- Every region that loads data shows the states the code has: full, empty (what belongs here), and stale or error where a collector can fail; loading is the page itself (server-rendered). The pages with no logic for a state (a failed load of one chart or one run, an undo) are listed in `docs/ui.md`, not drawn.

## Motion
- Character: still. A value changes when its source does; `--dur-micro` and `--dur-short` on `--ease-out`, colour and `transform` only (never size or position); no reveal, parallax or hover lift. Under reduced motion everything ends at once.

## Exports
The tokens are in `src/core/style.ts` (no `tokens.css`: the hub has no static CSS pipeline). Tailwind, DTCG or shadcn blocks are added here on request.
