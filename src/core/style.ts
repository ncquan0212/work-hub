// The hub's one stylesheet (modules may add their own scoped rules through Module.css). No script anywhere:
// every state here is CSS. Breakpoints in rem, mobile first: 40rem (dock → tabs), 48rem (2 columns),
// 60rem (tabs on the brand row), 80rem (3 columns), 120rem (4 columns). Colour tokens are OKLCH; the two colourways
// (graphite at night, paper by day) follow the OS setting (no toggle: the CSP allows no script).
// The stamp below must stay the first non-empty line of the CSS (Hallmark gate 20); the system itself is in /design.md.
export const CSS = String.raw`
/* Hallmark · shape: app screen · genre: modern-minimal · theme: Console (by request) · redesign: full
 * nav: top bar of the five groups and Hôm nay, a dock on phones · signature: per page (the alert ledger, the queue, the verdict line, the source ledger) · states: full, empty, error · console: graphite at night, paper by day
 * axes: dark/grotesk-sans/chromatic-amber · posture: restrained · contrast: pass · v2.0.0 */
/* Hallmark · pre-emit critique: P4 H4 E4 S3 R4 V4 · weakest: S, an operations console in graphite and amber could be any monitoring tool; each group got its own object (the queue with an amber edge, the verdict line over the difference chart, the DAU-led app table, the source ledger) */
/* Hallmark · waive 38iii · a count or qualifier beside a heading, reset to the heading's colour by "h3 .muted { color: inherit }" · the class is named muted but every head stays one colour and one weight */
/* Hallmark · dismissed 3 · .board is a responsive grid of panels and seams, no icon tiles in its cells · dismissed F7 · the field recipe is one control family and the quiet-ledger recipe repeats on purpose (design.md) */
/* Hallmark · dismissed 46a · every figure on a page is read from a source or computed from one, none is typed into markup · dismissed F1 · the straight quotes and dashes are in text Claude, a collector or a notification wrote, which is escaped data */
@font-face { font-family: "Hanken Grotesk"; font-style: normal; font-weight: 400 600; font-display: swap; src: url(/fonts/hanken-grotesk-vietnamese-v12.woff2) format("woff2"); unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB }
@font-face { font-family: "Hanken Grotesk"; font-style: normal; font-weight: 400 600; font-display: swap; src: url(/fonts/hanken-grotesk-latin-ext-v12.woff2) format("woff2"); unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF }
@font-face { font-family: "Hanken Grotesk"; font-style: normal; font-weight: 400 600; font-display: swap; src: url(/fonts/hanken-grotesk-latin-v12.woff2) format("woff2"); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD }
@font-face { font-family: "Reddit Mono"; font-style: normal; font-weight: 400 600; font-display: swap; src: url(/fonts/reddit-mono-vietnamese-v5.woff2) format("woff2"); unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB }
@font-face { font-family: "Reddit Mono"; font-style: normal; font-weight: 400 600; font-display: swap; src: url(/fonts/reddit-mono-latin-ext-v5.woff2) format("woff2"); unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF }
@font-face { font-family: "Reddit Mono"; font-style: normal; font-weight: 400 600; font-display: swap; src: url(/fonts/reddit-mono-latin-v5.woff2) format("woff2"); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD }
/* Console: amber is a person (what waits on the owner, the one primary control, the current place), cool blue is an instrument (a reading, a trace,
 * a version); ok and bad exist for status and diffs only. Three grounds, no shadow, no gradient. Light is the theme's own "paper" colourway. */
:root {
  --paper: oklch(98% 0.006 85); --paper-2: oklch(99.5% 0.003 85); --paper-3: oklch(94.5% 0.010 85); --raised: var(--paper-2);
  --ink: oklch(19% 0.010 60); --ink-2: oklch(34% 0.012 60); --muted: oklch(47% 0.012 60);
  --rule: oklch(88% 0.010 85); --rule-2: oklch(76% 0.012 85);
  /* fills carry text: --accent-fill is the amber used as a BACKGROUND (>= 4.5:1 with --accent-ink in both modes), --bad-fill the red; --control is the
     border of an input or a ghost button (>= 3:1 against the panel and the input ground, WCAG 1.4.11) */
  --accent-fill: var(--accent); --accent-fill-hover: oklch(46% 0.15 64); --bad-fill: oklch(50% 0.18 25); --control: oklch(58% 0.012 70);
  --accent: oklch(53% 0.165 66); --accent-deep: var(--accent-fill-hover); --accent-soft: oklch(93.5% 0.05 82); --accent-ink: oklch(99% 0.006 85);
  --cool: oklch(50% 0.14 250); --cool-soft: oklch(93% 0.035 250);
  --focus: var(--accent);
  --good: oklch(42% 0.13 150); --warn: oklch(46% 0.12 68); --bad: oklch(48% 0.18 25);
  --good-bg: oklch(94% 0.04 150); --warn-bg: var(--accent-soft); --bad-bg: oklch(94% 0.04 25); --info-bg: var(--cool-soft); --mute-bg: var(--paper-3);
  --c-raw: oklch(62% 0.012 85); --c-ma7: var(--cool); --c-ma28: oklch(46% 0.012 60); --c-grid: var(--rule);

  --font: "Hanken Grotesk", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --mono: "Reddit Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  --text-2xs: 0.6875rem; --text-xs: 0.75rem; --text-sm: 0.8125rem; --text-md: 0.9375rem; --text-lg: 1.125rem; --text-xl: 1.375rem; --text-2xl: 1.625rem; --text-fig: 2.25rem;
  --space-3xs: 2px; --space-2xs: 4px; --space-xs: 8px; --space-sm: 12px; --space-md: 16px; --space-lg: 20px; --space-xl: 32px; --space-2xl: 48px;
  --radius-card: 10px; --radius-inner: 6px; --radius-xs: 4px; --radius-pill: 4px;
  --gutter: max(var(--space-md), env(safe-area-inset-left), env(safe-area-inset-right)); --gap: var(--space-sm);
  --bar-h: 52px; --dock-h: 64px; --control-h: 40px; /* a button and the field beside it are the same height */
  --dur-micro: 120ms; --dur-short: 220ms; --ease-out: cubic-bezier(0.2, 0.7, 0.2, 1);
  --shadow-card: none;
  --shadow-raised: 0 0 0 1px var(--rule-2); /* a floating thing is told from the ground by a line, never a shadow */
  color-scheme: light dark;
}
@media (prefers-color-scheme: dark) { :root {
  --paper: oklch(17% 0.008 250); --paper-2: oklch(21% 0.009 250); --paper-3: oklch(13.5% 0.007 250);
  --ink: oklch(95% 0.005 250); --ink-2: oklch(83% 0.008 250); --muted: oklch(71% 0.010 250);
  --rule: oklch(31% 0.010 250); --rule-2: oklch(42% 0.012 250);
  --accent-fill: oklch(82% 0.15 80); --accent-fill-hover: oklch(77% 0.15 80); --bad-fill: oklch(70% 0.17 25); --control: oklch(54% 0.012 250);
  --accent: oklch(82% 0.15 80); --accent-soft: oklch(29% 0.05 80); --accent-ink: oklch(18% 0.04 75);
  --cool: oklch(77% 0.12 245); --cool-soft: oklch(29% 0.05 245);
  --focus: oklch(82% 0.15 80);
  --good: oklch(76% 0.15 150); --warn: oklch(82% 0.15 80); --bad: oklch(70% 0.17 25);
  --good-bg: oklch(24.5% 0.03 150); --bad-bg: oklch(24.5% 0.035 25);
  --c-raw: oklch(55% 0.012 250); --c-ma28: oklch(72% 0.02 250);
} }
@media (min-width: 40rem) { :root { --gutter: max(var(--space-lg), env(safe-area-inset-left), env(safe-area-inset-right)); --gap: var(--space-md) } }
@media (min-width: 80rem) { :root { --gutter: var(--space-xl); --gap: var(--space-lg) } }

/* base */
*, *::before, *::after { box-sizing: border-box }
html, body { overflow-x: clip }
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100% }
/* a #link must land below the sticky bar: one row up to 40rem and from 60rem, two rows (brand, then tabs) in between */
html { scroll-padding-top: calc(var(--bar-h) + env(safe-area-inset-top) + var(--space-md)) }
/* the dock covers the bottom of a phone: a link reached by Tab must scroll clear of it (WCAG 2.4.11) */
@media (max-width: 39.99rem) { html { scroll-padding-bottom: calc(var(--dock-h) + env(safe-area-inset-bottom) + var(--space-md)) } }
@media (min-width: 40rem) and (max-width: 59.99rem) { html { scroll-padding-top: calc(var(--bar-h) + 3rem + var(--space-md)) } }
body { margin: 0; background: var(--paper); color: var(--ink); font: 400 var(--text-md)/1.5 var(--font); font-synthesis: none;
  -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility }
::selection { background: color-mix(in oklab, var(--accent) 26%, transparent) }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px }
h1, h2, h3 { font-weight: 500; letter-spacing: -0.02em; line-height: 1.2; margin: 0; text-wrap: balance; overflow-wrap: break-word; min-width: 0 }
h1 { font-size: var(--text-2xl); letter-spacing: -0.03em; line-height: 1.1 } h2 { font-size: var(--text-lg) } h3 { font-size: var(--text-md) }
b, strong { font-weight: 600 }
p { margin: 0; text-wrap: pretty }
a { color: inherit; text-decoration: underline; text-decoration-color: var(--rule-2);
  text-decoration-thickness: 1.5px; text-underline-offset: 3px; transition: color var(--dur-micro) var(--ease-out), text-decoration-color var(--dur-micro) var(--ease-out) }
@media (hover: hover) { a:hover { text-decoration-color: var(--accent) } }
.md a { color: var(--cool); text-decoration-color: color-mix(in oklab, var(--cool) 45%, transparent) }
@media (hover: hover) { .md a:hover { text-decoration-color: var(--accent) } }
code, pre, .tag, .measured { font-family: var(--mono) }
code { font-size: 0.88em }
/* what an instrument or the system wrote (a reading, an id, a time, a diff): the mono face, tabular, slashed zero */
.measured { color: var(--cool); font-variant-numeric: tabular-nums slashed-zero }
img, svg { max-width: 100% }

/* shell: crisp elevated bar with tabs (≥ 40rem) or a bottom dock (phones) */
.top { position: sticky; top: 0; z-index: 300; background: var(--paper); border-bottom: 1px solid var(--rule);
  padding-top: env(safe-area-inset-top) }
.top-in { max-width: 160rem; margin: 0 auto; padding: 0 var(--gutter); min-height: var(--bar-h);
  display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; column-gap: var(--space-lg) }
.wordmark { font-weight: 500; font-size: var(--text-md); letter-spacing: -0.02em; text-decoration: none; white-space: nowrap; display: inline-flex; align-items: center; gap: var(--space-xs); min-height: 44px }
.skip { position: absolute; left: var(--gutter); top: var(--space-xs); z-index: 400; font-weight: 500 }
.skip:not(:focus) { width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap }
.skip:focus { padding: var(--space-xs) var(--space-md); border-radius: var(--radius-inner); background: var(--paper-2); color: var(--ink); box-shadow: inset 0 0 0 2px var(--focus), var(--shadow-raised) }
main:focus { outline: none } /* the skip link moves focus here: the page itself is not a control */
.wordmark svg { width: 20px; height: 20px; color: var(--ink); flex-shrink: 0 }
.wordmark svg circle:first-child { color: var(--accent) }
.clock { justify-self: end; text-align: right; font-size: var(--text-xs); color: var(--muted); line-height: 1.35; font-variant-numeric: tabular-nums; white-space: nowrap;
  display: grid; justify-items: end; gap: 1px }
.clock b { color: var(--ink); font-weight: 500; font-variant-numeric: tabular-nums }
.clock-sync { font-size: var(--text-2xs); color: var(--muted) }
/* the clock and, when a module lists notifications, the bell before it (accent count: unread is news, not trouble) */
.top-end { justify-self: end; display: flex; align-items: center; gap: var(--space-xs); min-width: 0 }
.bell { position: relative; display: inline-grid; place-items: center; width: 40px; height: 40px; flex-shrink: 0; border-radius: var(--radius-inner); color: var(--ink-2); text-decoration: none;
  transition: background-color var(--dur-micro) var(--ease-out), color var(--dur-micro) var(--ease-out) }
.bell svg { width: 20px; height: 20px }
.bell .count { position: absolute; top: 3px; right: 2px; min-width: 17px; height: 17px; font-size: var(--text-2xs); background: var(--accent-fill); color: var(--accent-ink) }
@media (hover: hover) { .bell:hover { color: var(--ink); background: var(--paper-3) } }
@media (pointer: coarse) { .bell { width: 44px; height: 44px } }
.tabs { display: none }
.tabs a, .dock a { text-decoration: none; color: var(--muted); white-space: nowrap; transition: background-color var(--dur-micro) var(--ease-out), color var(--dur-micro) var(--ease-out) }
/* a count is a person's attention (what waits on the owner): amber, not red */
.count { display: inline-grid; place-items: center; min-width: 18px; height: 18px; padding: 0 var(--space-2xs); border-radius: var(--radius-pill);
  background: var(--accent-fill); color: var(--accent-ink); font-size: var(--text-2xs); font-weight: 600; font-family: var(--mono); font-variant-numeric: tabular-nums; line-height: 1 }
.dock { position: fixed; z-index: 300; inset: auto 0 0 0; display: grid; grid-template-columns: repeat(var(--n, 6), minmax(0, 1fr));
  background: var(--paper); border-top: 1px solid var(--rule); padding: 0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left) }
.dock a { position: relative; display: grid; justify-items: center; align-content: center; gap: var(--space-3xs); min-height: var(--dock-h); font-size: var(--text-2xs); font-weight: 500; letter-spacing: -0.01em }
.dock svg { width: 22px; height: 22px; flex-shrink: 0 }
.dock a[aria-current="page"] { color: var(--accent); font-weight: 500; box-shadow: inset 0 2px 0 var(--accent) }
.dock a[aria-current="page"] svg { color: var(--accent) }
.dock .count { position: absolute; top: 6px; left: calc(50% + 6px); min-width: 18px; height: 18px; font-size: var(--text-2xs) }
body { padding-bottom: calc(var(--dock-h) + env(safe-area-inset-bottom)) }
@media (min-width: 40rem) {
  body { padding-bottom: 0 }
  .dock { display: none }
  .top-in { grid-template-columns: auto minmax(0, 1fr); grid-template-areas: "brand clock" "tabs tabs" }
  .wordmark { grid-area: brand } .top-end { grid-area: clock }
  /* text tabs, the current one marked by a 2px amber line on the bar's edge (no icons: the labels are short and the dock keeps its own) */
  .tabs { grid-area: tabs; display: flex; gap: var(--space-xs); overflow-x: auto; scrollbar-width: none }
  .tabs::-webkit-scrollbar { display: none }
  .tabs a { display: inline-flex; align-items: center; gap: var(--space-xs); min-height: 44px; padding: 0 var(--space-xs); font-weight: 500; font-size: var(--text-sm) }
  .tabs svg { display: none }
  .tabs a[aria-current="page"] { color: var(--accent); box-shadow: inset 0 -2px 0 var(--accent) }
  .tabs a:focus-visible { outline-offset: -2px } /* the strip scrolls, so it clips an outline drawn outside the tab */
}
@media (min-width: 40rem) and (hover: hover) { .tabs a:not([aria-current="page"]):hover { color: var(--ink) } }
@media (min-width: 60rem) {
  .top-in { grid-template-columns: auto minmax(0, 1fr) auto; grid-template-areas: "brand tabs clock" }
  .tabs { justify-content: center; gap: var(--space-md); align-self: stretch }
}

/* page: full width, capped at 2560px */
.page { max-width: 160rem; margin: 0 auto; padding: var(--space-md) var(--gutter) var(--space-2xl); display: grid; gap: var(--space-md); min-width: 0 }
@media (min-width: 40rem) { .page { padding-top: var(--space-lg); gap: var(--space-lg) } }
.page-head { display: grid; gap: var(--space-2xs); padding-bottom: var(--space-sm); border-bottom: 1px solid var(--rule); min-width: 0 }
.crumb { font-size: var(--text-sm); color: var(--muted) }
.crumb a { color: var(--cool); text-decoration-color: color-mix(in oklab, var(--cool) 45%, transparent) }
.page-head .lede { color: var(--muted); font-size: var(--text-sm) }

/* bare page (a chart's full-screen view): no brand row, no dock */
body.bare { padding-bottom: 0 }
.bare .page { padding-top: max(var(--space-sm), env(safe-area-inset-top)); padding-bottom: max(var(--space-lg), env(safe-area-inset-bottom)) }

/* the board: panels in 1 / 2 / 3 / 4 columns */
.board { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--gap); align-items: start; grid-auto-flow: row dense }
.board > * { min-width: 0 }
.span-all { grid-column: 1 / -1 }
@media (min-width: 48rem) { .board { grid-template-columns: repeat(2, minmax(0, 1fr)) } .span-2, .span-3 { grid-column: 1 / -1 } }
@media (min-width: 80rem) { .board { grid-template-columns: repeat(3, minmax(0, 1fr)) } .span-2 { grid-column: span 2 } }
@media (min-width: 120rem) { .board { grid-template-columns: repeat(4, minmax(0, 1fr)) } .span-3 { grid-column: span 3 } }
/* a board with a rail: the main grid and a stack of narrower panels, each a column of its own. From 80rem they sit side by
   side (the rail can stay in view with .is-sticky); below it the rail follows the main stack, in two columns from 48rem */
.split { display: grid; gap: var(--gap); align-items: start; min-width: 0 }
.split > * { min-width: 0 }
.rail { display: grid; gap: var(--gap); align-content: start; align-items: start } /* two panels side by side are not stretched to the taller one */
.rail > .panel, .rail > section { grid-column: auto }
@media (min-width: 48rem) { .rail { grid-template-columns: repeat(2, minmax(0, 1fr)) } .rail > .span-all { grid-column: 1 / -1 } }
@media (min-width: 80rem) {
  .split { grid-template-columns: minmax(0, 1fr) minmax(20rem, 26rem) }
  .rail { grid-template-columns: minmax(0, 1fr) }
  .rail.is-sticky { position: sticky; top: calc(var(--bar-h) + var(--gap)); max-height: calc(100dvh - var(--bar-h) - 2 * var(--gap)); overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin }
  .split > .board { grid-template-columns: repeat(2, minmax(0, 1fr)) }
  .split .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)) }
}
@media (min-width: 120rem) { .split .tiles { grid-template-columns: repeat(4, minmax(0, 1fr)) } }
/* the main stack stays at two columns at every width: its panels are wide (tables, lists), and a third column only ever held holes.
   A span-3 (and a span-2 in a two-column grid) is the whole row, not a made-up extra column */
@media (min-width: 80rem) { .split > .board > .span-2, .split > .board > .span-3 { grid-column: 1 / -1 } }
.board-head { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2xs) var(--space-sm); margin-top: var(--space-xs) }
.board-head:first-child { margin-top: 0 }
.board-head p { color: var(--muted); font-size: var(--text-sm) }
.board-head .act { margin-left: auto; font-size: var(--text-sm); white-space: nowrap }

/* panel: one step up from the ground, cut out by a 1px hairline, no shadow. Panels that belong together are one surface: .seam */
.panel, section { background: var(--paper-2); color: var(--ink); border: 1px solid var(--rule); border-radius: var(--radius-card);
  padding: var(--space-md); min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); /* one column that may shrink: an opened <details> holding a table took the table's width and overflowed a phone-wide panel, clipped */ gap: var(--space-sm); align-content: start }
@media (min-width: 40rem) { .panel, section { padding: var(--space-lg) } }
.panel-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2xs) var(--space-sm); min-width: 0 }
.panel-head h2 { flex: 0 1 auto }
.panel-head .note { color: var(--muted); font-size: var(--text-sm); flex: 0 1 auto; min-width: 0 }
.panel-head .act { margin-left: auto; font-size: var(--text-sm); white-space: nowrap }
.panel-head .act a { color: var(--cool); font-weight: 500; text-decoration-color: color-mix(in oklab, var(--cool) 45%, transparent) }
@media (hover: hover) { .panel-head .act a:hover { text-decoration-color: var(--cool) } }
/* cells cut from one surface: a 1px seam between them, the outer line and radius on the group (a bento of figures, a row of app tiles) */
.seam { display: grid; gap: 1px; background: var(--rule); border: 1px solid var(--rule); border-radius: var(--radius-card); overflow: hidden; min-width: 0 }
.seam > * { background: var(--paper-2); min-width: 0; border: 0; border-radius: 0; padding: var(--space-md) }
@media (min-width: 40rem) { .seam > * { padding: var(--space-lg) } }
.seam, .tiles.seam { gap: 1px } /* a .tiles group is also a seam: its own gap (further down) must not open the seams */
/* a group whose last row may be short (the app tiles: one owner has 3 apps, another 5) draws its seams as lines on the cells, not as the
   ground showing through a gap: the empty cell is then plain panel, never a grey slab. The cells grow 1px up and left so the first row and
   column's lines fall under the clip */
.tiles.seam { gap: 0; background: var(--paper-2) }
.tiles.seam > * { margin: -1px 0 0 -1px; box-shadow: inset 1px 1px 0 var(--rule) }
.seam > :focus-visible { outline-offset: -2px } /* the group clips its edge cells, so a ring drawn outside would be cut */
.needs-you { background: color-mix(in oklab, var(--accent) 9%, var(--paper-2)); box-shadow: inset 2px 0 0 var(--accent) } /* a panel that holds something for the owner: the amber edge of "a person" */
.panel h3 { margin-top: var(--space-xs) }
.panel h3:first-child { margin-top: 0 }

/* text helpers */
.muted { color: var(--muted); font-weight: inherit }
/* a count or a qualifier beside a heading is part of the heading: one colour, one weight (Hallmark 38iii), only a step smaller */
h1 .muted, h2 .muted, h3 .muted { color: inherit; font-size: 0.85em }
.sub { font-size: var(--text-sm); margin-top: var(--space-3xs); overflow-wrap: anywhere }
.label { display: block; font-size: var(--text-sm); font-weight: 500; color: var(--ink-2) }
/* a figure is the loudest thing on a page. Hanken's digits are all one width (tabular by default), and its comma stays narrow where a
   mono face leaves a hole in 99,76%: the mono face is kept for ids, times, versions and code */
.big { color: var(--cool); font-size: var(--text-xl); font-weight: 500; font-variant-numeric: tabular-nums; letter-spacing: -0.02em }
.fig { color: var(--cool); font-size: var(--text-fig); font-weight: 500; line-height: 1; letter-spacing: -0.035em; font-variant-numeric: tabular-nums }
.ok-t { color: var(--good) } .warn-t { color: var(--warn) } .bad-t { color: var(--bad) }
.calm { color: var(--good); font-weight: 500 }
.wrap { overflow-wrap: anywhere }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2xs) var(--space-xs); min-width: 0 }
.row > * { min-width: 0; overflow-wrap: anywhere }
.inline { display: flex; flex-wrap: wrap; gap: var(--space-xs); align-items: center }
.cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: var(--space-lg) }
.facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); gap: var(--space-sm) var(--space-lg) }
.facts > * { min-width: 0 }

/* chips carry state only: the label face in a 1px line at 4px radius, tinted by meaning (amber: a person or a deviation, cool: an instrument,
   ok and bad: status). Sentence case, never a capital label. Tags are ids and codes in the mono face. */
.pill { display: inline-flex; align-items: center; gap: var(--space-2xs); font-size: var(--text-xs); font-weight: 500; line-height: 1; padding: var(--space-2xs) var(--space-xs); border: 1px solid var(--rule-2); border-radius: var(--radius-pill); white-space: nowrap; vertical-align: middle }
.pill.ok { color: var(--good); background: var(--good-bg); border-color: color-mix(in oklab, var(--good) 40%, transparent) }
.pill.warn { color: var(--ink); background: var(--warn-bg); border-color: color-mix(in oklab, var(--accent) 55%, transparent) }
.pill.bad { color: var(--bad); background: var(--bad-bg); border-color: color-mix(in oklab, var(--bad) 40%, transparent) }
.pill.info { color: var(--ink); background: var(--info-bg); border-color: color-mix(in oklab, var(--cool) 45%, transparent) }
.pill.mute { color: var(--muted); background: transparent; border-color: var(--rule) }
.tag { color: var(--cool); display: inline-block; font-size: var(--text-xs); line-height: 1.4; padding: 0 var(--space-xs); border-radius: var(--radius-xs); background: var(--paper-3); border: 1px solid var(--rule); white-space: nowrap; max-width: 100%; overflow: hidden; text-overflow: ellipsis; vertical-align: middle }
.delta { font-size: var(--text-sm); font-weight: 500; font-variant-numeric: tabular-nums; white-space: nowrap }

/* lists */
.list { list-style: none; margin: 0; padding: 0; display: grid }
.list > li { padding: var(--space-sm) 0; border-top: 1px solid var(--rule); min-width: 0 }
.list > li:first-child { border-top: 0; padding-top: 0 } .list > li:last-child { padding-bottom: 0 }
.list a, table a { text-decoration: none }
@media (hover: hover) { .list a:hover, table a:hover { text-decoration: underline; text-decoration-color: var(--accent) } }
.alerts { list-style: none; margin: 0; padding: 0; display: grid }
.alerts > li { display: flex; align-items: center; gap: var(--space-sm); padding: var(--space-sm) 0; border-top: 1px solid var(--rule); overflow-wrap: anywhere }
.alerts > li > .alert-text { flex: 1 1 auto; min-width: 0 }
.alert-text .pill { margin-right: var(--space-xs) } /* the other lists of .alerts (consoles, track) have a pill and a span: the flex gap alone spaces them */
.alerts > li:first-child { border-top: 0; padding-top: 0 } .alerts > li:last-child { padding-bottom: 0 }
.alerts .src { font-weight: 600 }
/* the way on: its own underlined link at the end of the line ("something, and where to look"); an outlined button repeated on every row was
   the loudest thing on the page and took a fifth of a phone's row */
.alert-go { flex-shrink: 0; display: inline-flex; align-items: center; min-height: 32px; padding: 0 var(--space-xs); font-size: var(--text-sm); font-weight: 500; color: var(--cool);
  text-decoration: underline; text-decoration-color: color-mix(in oklab, var(--cool) 45%, transparent); text-decoration-thickness: 1.5px; text-underline-offset: 3px }
@media (hover: hover) { .alert-go:hover { text-decoration-color: var(--cool) } }
@media (pointer: coarse) { .alert-go { min-height: 44px; min-width: 44px; justify-content: center } }
/* wide main stack: two columns of lines, so "Xem" stays near its text and ten lines are five rows, not ten */
@media (min-width: 120rem) {
  .split .alerts { grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--space-xl) }
  .split .alerts > li:nth-child(2) { border-top: 0; padding-top: 0 }
  .split .alerts > li:nth-last-child(2):nth-child(odd) { padding-bottom: 0 }
}
.alert-seen { flex-shrink: 0 } .alert-seen button { min-height: 30px; padding: 0 var(--space-sm); font-size: var(--text-xs) }
/* phone: past the first lines the rest folds behind "Xem thêm N" (a checkbox and its label, no script) */
.more-toggle { position: absolute; opacity: 0; pointer-events: none }
@media (min-width: 48rem) { .more-toggle { display: none } } /* no fold from 48rem: not a tab stop either */
.more-label { display: none }
@media (max-width: 47.99rem) {
  .alerts-wrap { display: grid; gap: var(--space-xs) }
  .alerts-wrap .alert-extra { display: none }
  .more-toggle:checked ~ .alerts .alert-extra { display: flex }
  .more-label { display: inline-flex; align-items: center; justify-self: start; min-height: 44px; padding: 0 var(--space-sm); border: 1px solid var(--control); border-radius: var(--radius-inner); color: var(--ink); font-size: var(--text-sm); font-weight: 500; cursor: pointer }
  .more-toggle:checked ~ .more-label .when-closed, .more-toggle:not(:checked) ~ .more-label .when-open { display: none }
  .more-toggle:focus-visible ~ .more-label { outline: 2px solid var(--focus); outline-offset: 2px }
}
.empty { color: var(--muted); font-size: var(--text-sm); padding: var(--space-sm) 0 }

/* tables: hairline rows, sentence-case heads, the first column held on a phone */
.scroll { overflow-x: auto; overscroll-behavior-x: contain; margin: 0 calc(-1 * var(--space-md)); padding: 0 var(--space-md) }
@media (min-width: 40rem) { .scroll { margin: 0 calc(-1 * var(--space-lg)); padding: 0 var(--space-lg) } }
table { border-collapse: collapse; width: 100%; font-size: var(--text-sm); font-variant-numeric: tabular-nums }
th, td { text-align: left; padding: var(--space-xs) var(--space-sm); border-bottom: 1px solid var(--rule); white-space: nowrap; vertical-align: top }
th:first-child, td:first-child { padding-left: 0 } th:last-child, td:last-child { padding-right: 0 }
thead th { font-size: var(--text-xs); font-weight: 500; color: var(--muted); border-bottom-color: var(--rule-2); vertical-align: bottom }
tbody tr:last-child > * { border-bottom: 0 }
td.wrap { white-space: normal; min-width: 14rem }
.num { text-align: right; font-variant-numeric: tabular-nums }
@media (hover: hover) { tbody tr:hover > * { background: color-mix(in oklab, var(--paper-3) 55%, transparent) } }
@media (max-width: 47.99rem) {
  .scroll table tr > :first-child { position: sticky; left: 0; z-index: 1; background: var(--paper-2); box-shadow: 1px 0 0 var(--rule); padding-right: var(--space-sm) }
}

/* a table that restacks on a phone: one block per row, the first two cells (what the row is, its state) on top,
   the rest in two columns below, a td.wrap across both; a cell's data-label shows before its value */
@media (max-width: 47.99rem) {
  table.restack, table.restack tbody { display: block }
  table.restack thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap }
  table.restack tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--space-2xs) var(--space-md); align-items: baseline; padding: var(--space-sm) 0; border-bottom: 1px solid var(--rule) }
  table.restack tbody tr:first-child { padding-top: 0 }
  table.restack tbody tr:last-child { border-bottom: 0; padding-bottom: 0 }
  .scroll table.restack tr > * { display: block; position: static; padding: 0; border: 0; box-shadow: none; background: none; white-space: normal; min-width: 0; text-align: left }
  .scroll table.restack tr > :nth-child(even) { justify-self: end; text-align: right }
  .scroll table.restack tr > td.wrap { grid-column: 1 / -1; justify-self: stretch; text-align: left }
  table.restack td:empty { display: none }
  table.restack td[data-label]::before { content: attr(data-label) " "; color: var(--muted) }
}

/* disclosure */
details > summary { cursor: pointer; list-style: none; display: inline-flex; align-items: center; gap: var(--space-2xs); color: var(--ink-2); font-size: var(--text-sm); font-weight: 500; min-height: 32px }
details > summary::-webkit-details-marker { display: none }
details > summary::before { content: ""; width: 6px; height: 6px; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(-45deg); margin: 0 var(--space-2xs); transition: transform var(--dur-micro) var(--ease-out) }
details[open] > summary::before { transform: rotate(45deg) }
details[open] > summary { margin-bottom: var(--space-xs) }

/* forms: a field sits on the deepest ground inside a 1px line at 6px; its focus ring is an outline that appears at once (nothing fades in) */
form { display: grid; gap: var(--space-sm); margin: 0; min-width: 0 }
input[type=text], input[type=number], input[type=date], input:not([type]), textarea, select {
  font: inherit; font-size: max(16px, var(--text-md)); color: var(--ink); background: var(--paper-3); border: 1px solid var(--control); border-radius: var(--radius-inner);
  padding: 0 var(--space-sm); min-height: var(--control-h); width: 100% }
@media (pointer: fine) { input[type=text], input[type=number], input[type=date], input:not([type]), textarea, select { font-size: var(--text-sm) } }
@media (pointer: coarse) { input[type=text], input[type=number], input[type=date], input:not([type]), select { min-height: 44px } }
textarea { padding: var(--space-sm); min-height: 7rem; resize: vertical; line-height: 1.5 }
select { appearance: none; padding-right: var(--space-xl);
  background-image: linear-gradient(45deg, transparent 50%, var(--muted) 50%), linear-gradient(135deg, var(--muted) 50%, transparent 50%);
  background-position: calc(100% - 18px) 50%, calc(100% - 12px) 50%; background-size: 6px 6px; background-repeat: no-repeat }
@media (hover: hover) { input:hover, textarea:hover, select:hover { border-color: var(--muted) } }
input:focus-visible, textarea:focus-visible, select:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px }
input[type=checkbox] { accent-color: var(--accent); width: 17px; height: 17px; margin: 0 }
label { font-size: var(--text-sm); font-weight: 500; color: var(--ink-2) }
::placeholder { color: var(--muted); opacity: 1 }
/* the pair: one amber primary per view beside the outline control, both at 6px, the label face at 500 */
button, .btn { font: inherit; font-size: var(--text-sm); font-weight: 500; display: inline-flex; align-items: center; justify-content: center; gap: var(--space-xs);
  min-height: var(--control-h); padding: 0 var(--space-md); border: 1px solid var(--accent-fill); border-radius: var(--radius-inner); background: var(--accent-fill); color: var(--accent-ink);
  cursor: pointer; justify-self: start; white-space: nowrap; text-decoration: none;
  transition: background-color var(--dur-micro) var(--ease-out), border-color var(--dur-micro) var(--ease-out), transform var(--dur-micro) var(--ease-out) }
@media (hover: hover) { button:hover, .btn:hover { background: var(--accent-fill-hover); border-color: var(--accent-fill-hover) } }
button:active, .btn:active { transform: translateY(1px) }
button.ghost, .btn.ghost { background: var(--paper-2); color: var(--ink); border-color: var(--control) }
@media (hover: hover) { button.ghost:hover, .btn.ghost:hover { background: var(--paper-3); border-color: var(--muted) } }
button.danger { background: transparent; color: var(--bad); border-color: var(--bad) }
@media (hover: hover) { button.danger:hover { background: var(--bad-bg); border-color: var(--bad) } }
button:disabled { opacity: 0.55; cursor: not-allowed }
@media (pointer: coarse) { button, .btn { min-height: 44px } }

/* conversation */
.msg { padding: var(--space-sm) var(--space-md); border-radius: var(--radius-card); background: var(--paper-3); border: 1px solid var(--rule); overflow-wrap: anywhere; white-space: pre-wrap; max-width: 75ch }
.msg.me { background: var(--accent-soft); border-color: color-mix(in oklab, var(--accent) 40%, transparent); justify-self: end } /* the owner is a person: amber */
.msg .who { font-size: var(--text-xs); font-weight: 500; color: var(--muted); margin-bottom: var(--space-2xs); white-space: normal }
pre { font-size: var(--text-xs); line-height: 1.5; background: var(--paper-3); border: 1px solid var(--rule); padding: var(--space-sm); border-radius: var(--radius-inner); overflow-x: auto; margin: 0 }

/* Markdown from Claude (core/md.ts): normal wrapping inside a pre-wrap .msg, spaced blocks */
.md { white-space: normal; min-width: 0 }
:where(.md) :is(ul, ol, blockquote, hr) { margin: 0 } /* :where keeps this below the spacing rules */
.md ul, .md ol { padding-left: 1.4em }
.md > * + *, .md li > ul, .md li > ol { margin-top: var(--space-xs) }
.md > * + h3 { margin-top: var(--space-md) }
.md li + li { margin-top: var(--space-3xs) }
.md li:has(> input) { list-style: none }
.md li > input { margin: 0 var(--space-xs) 0 -1.3em; vertical-align: -0.1em; accent-color: var(--accent) }
.md blockquote { padding-left: var(--space-sm); box-shadow: inset 2px 0 0 var(--rule-2); color: var(--muted) }
.md hr { border: 0; border-top: 1px solid var(--rule) }
.md pre, .md :not(pre) > code { background: var(--paper-2); border: 1px solid var(--rule) }
.md :not(pre) > code { padding: 0.05em 0.35em; border-radius: var(--radius-xs) }

/* charts (lib/svg.ts) */
svg.chart { width: 100%; height: auto; display: block; overflow: visible }
svg.chart text { font: 500 var(--text-2xs) var(--font); fill: var(--muted); font-variant-numeric: tabular-nums }
svg.chart .grid { stroke: var(--c-grid); stroke-width: 1 }
svg.chart .raw { stroke: var(--c-raw); stroke-width: 1.25; fill: none; stroke-linejoin: round }
svg.chart .s1 { stroke: var(--c-ma7); stroke-width: 2; fill: none; stroke-linejoin: round; stroke-linecap: round }
svg.chart .s2 { stroke: var(--c-ma28); stroke-width: 2; fill: none; stroke-linejoin: round; stroke-linecap: round; stroke-dasharray: 5 4 }
svg.chart .dot { fill: var(--c-ma7); stroke: var(--paper-2); stroke-width: 2 }
svg.chart .rug { stroke: var(--ink-2); stroke-width: 1.5 }
svg.chart .hit { fill: transparent }
@media (hover: hover) { svg.chart .hit:hover { fill: var(--ink); fill-opacity: 0.05 } }
svg.chart text.val { fill: var(--ink); font-weight: 500 }
.legend { display: flex; flex-wrap: wrap; gap: var(--space-2xs) var(--space-md); font-size: var(--text-xs); color: var(--muted) }
.legend i { display: inline-block; width: 16px; height: 2px; vertical-align: middle; margin-right: var(--space-2xs); border-radius: 1px }
.legend .raw { background: var(--c-raw) } .legend .s1 { background: var(--c-ma7) }
.legend .s2 { background: repeating-linear-gradient(90deg, var(--c-ma28) 0 5px, transparent 5px 9px) }
svg.spark { display: block; width: 100%; height: 40px; overflow: visible }
svg.spark .raw { stroke: var(--c-raw); stroke-width: 1.25; fill: none; vector-effect: non-scaling-stroke }
svg.spark .s1 { stroke: var(--c-ma7); stroke-width: 2; fill: none; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke }
svg.spark .area { fill: var(--c-ma7); fill-opacity: 0.09 }
@media (prefers-color-scheme: dark) { svg.spark .area { fill-opacity: 0.14 } }
/* bigChart (the zoom page): the plot stretches to its box, the labels are HTML placed in % so they keep their size */
.bigchart { display: grid; grid-template-columns: 3.75rem minmax(0, 1fr) 4.75rem; grid-template-rows: minmax(0, 1fr) 1.75rem; height: 100%;
  padding-top: var(--space-xs); font-size: var(--text-xs); line-height: 1; color: var(--muted); font-variant-numeric: tabular-nums }
.bigchart > div { position: relative; min-width: 0; min-height: 0 }
.bc-y span, .bc-end span { position: absolute; transform: translateY(-50%); white-space: nowrap }
.bc-y span { right: var(--space-xs) }
.bc-end span { left: var(--space-xs); color: var(--ink); font-weight: 500; font-size: var(--text-sm) }
.bc-x { grid-column: 2 }
.bc-x span { position: absolute; top: var(--space-xs); transform: translateX(-50%); white-space: nowrap }
@media (max-width: 39.99rem) { .bc-x .odd { display: none } }
.bigchart svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible }
.bigchart svg * { vector-effect: non-scaling-stroke }
.bigchart .grid { stroke: var(--c-grid); stroke-width: 1 }
.bigchart .raw { stroke: var(--c-raw); stroke-width: 1.5; fill: none; stroke-linejoin: round }
.bigchart .s1 { stroke: var(--c-ma7); stroke-width: 2.5; fill: none; stroke-linejoin: round; stroke-linecap: round }
.bigchart .s2 { stroke: var(--c-ma28); stroke-width: 2.5; fill: none; stroke-linejoin: round; stroke-linecap: round; stroke-dasharray: 6 5 }
.bc-rug { position: absolute; bottom: 0; width: 2px; height: 8px; margin-left: -1px; background: var(--ink-2) }
.bigchart .hit { fill: transparent }
@media (hover: hover) { .bigchart .hit:hover { fill: var(--ink); fill-opacity: 0.05 } }
.bc-dot { position: absolute; width: 8px; height: 8px; margin: calc(-1 * var(--space-2xs)) 0 0 calc(-1 * var(--space-2xs)); border-radius: 50%; background: var(--c-ma7); box-shadow: 0 0 0 2px var(--paper-2) }
.charts { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 22rem), 1fr)); gap: var(--gap) }
.chart-card { min-width: 0 }
.chart-card .head { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2xs) var(--space-sm); margin-bottom: var(--space-2xs) }

/* Hôm nay: the four apps' pulse (and Develop Kanban cards) */
.tiles { grid-column: 1 / -1; display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--gap) }
@media (min-width: 40rem) { .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)) } }
@media (min-width: 80rem) { .tiles { grid-template-columns: repeat(4, minmax(0, 1fr)) } }
.tile { position: relative; background: var(--paper-2); border: 1px solid var(--rule); border-radius: var(--radius-card);
  padding: var(--space-md); display: grid; gap: var(--space-xs); align-content: start; min-width: 0; text-decoration: none;
  transition: border-color var(--dur-micro) var(--ease-out) }
@media (min-width: 40rem) { .tile { padding: var(--space-lg) } }
@media (hover: hover) { a.tile:hover { border-color: var(--rule-2) } }
.tile-name { display: flex; justify-content: space-between; align-items: baseline; gap: var(--space-xs); font-weight: 500 }
.tile-name span { font-weight: 400; color: var(--muted); font-size: var(--text-sm) }
.tile-fig { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2xs) var(--space-xs) }
.tile-fig .unit { color: var(--muted); font-size: var(--text-sm) }
.kv { display: grid; gap: var(--space-2xs); margin: var(--space-2xs) 0 0; font-size: var(--text-sm) }
.kv > div { display: flex; justify-content: space-between; align-items: baseline; gap: var(--space-sm); padding-top: var(--space-2xs); border-top: 1px solid var(--rule) }
.kv dt { color: var(--muted) } .kv dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap }

/* phone: the board and its rail are one stack, so what waits on the owner (the rail's Đang chờ bạn) sits right under what needs attention and the
   rest of the rail follows the board, as before */
@media (max-width: 47.99rem) {
  .split, .split > .board, .split > .rail { display: contents }
  .split .board > * { order: 2 } .split #alerts { order: 0 } .split #waiting { order: 1 } .split .rail > :not(#waiting) { order: 3 }
}

/* touch: everything pressed is 44px high (WCAG 2.5.8 asks 24, Apple and Material ask 44 to 48); a link in a line of text keeps its line */
@media (pointer: coarse) {
  .tabs a, details > summary { min-height: 44px }
  .crumb a, .panel-head .act a, .alert-go, .list a, .usage-line a { display: inline-flex; align-items: center; min-height: 44px }
}
/* Windows high contrast: colours are replaced, so what was told apart by a fill needs a line */
@media (forced-colors: active) {
  button, .btn, .pill, .tag { border: 1px solid ButtonText }
  .count { border: 1px solid ButtonText }
  .seam { gap: 0 } .seam > * { border: 1px solid CanvasText }
  .needs-you { border-left: 3px solid Highlight; box-shadow: none }
  .tabs a[aria-current="page"], .dock a[aria-current="page"] { border-bottom: 2px solid Highlight; box-shadow: none }
}
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; scroll-behavior: auto !important } }
@media print { .top, .dock { display: none } body { padding: 0 } .panel, section { break-inside: avoid } }
`
