// D · Theo dõi bản 2 (architecture.md "Theo dõi", owner approved T1, T2, T3 on 2026-11-09): comparison runs ("đợt so sánh") on cohorts
// fixed at install, suggested from Remote Config history, the data and Play Console, confirmed by the owner. Bản 1's
// daily D0 facts by version and experiment_group still feed /track/version and the Report's release markers.
// Files: runs.ts (pure logic, tested), store.ts (tables, collector parts), view.ts (pages), play.ts (T3), version.ts (bản 1 page).
import { APPS } from '../../config.ts'
import { board, empty, section } from '../../core/html.ts'
import { NotConfigured, type Alert, type Module, type Res } from '../../core/types.ts'
import { fromVnInput } from './runs.ts'
import { collectAll, confirmRun, getRun, getState, initStore, insertRun, listRuns, releases, setStatus, updateRun, useRcTimes } from './store.ts'
import { versionPage } from './version.ts'
import { boardPanel, readForm, runForm, runPage, runStats, suggestionOrder } from './view.ts'

export { initStore, saveRan, saveTFacts } from './store.ts'
export { signP } from './version.ts'

export type TrackData = {
  crashByVersion: Record<string, { version: string; build: string; crashFree: number | null; users: number }[]>
  releases: { app: string; day: string; version: string }[]
}

const notFound = (): Res => ({ title: 'Không có đợt', body: board(section('Đợt so sánh', empty('Không có đợt này.'), '', '', { span: 'all' })), status: 404 })
const runOf = (v: { db: any }, id: string) => getRun(v.db, Number(id))

export const track: Module<TrackData> = {
  id: 'track', title: 'Theo dõi', group: 'track', every: 30 * 60, timeout: 50 * 60,

  init: initStore,

  async collect({ now, signal, db }) {
    if (!APPS.length) throw new NotConfigured('chưa có app trong data/config.json')
    const errors = await collectAll(db, now, signal)
    if (errors.length) throw new Error(errors.join('; '))
    return { crashByVersion: getState(db, 'crash')?.info?.crash ?? {}, releases: releases(db, now) }
  },

  panel: boardPanel,

  // warn, not bad: evaluate() already notified the SRM once; a "Gấp" line would push it again at night, every day
  alerts(_s, v): Alert[] {
    return listRuns(v.db, ['active']).filter(r => r.srm).map(r => {
      const st = runStats(v.db, r)
      return { tone: 'warn', text: `Đợt ${r.name} bị SRM: user mới ${st.sizes.map(s => s.toLocaleString('vi-VN')).join(' : ')}, kỳ vọng ${r.weights.join(':')}`, href: `/track/run/${r.id}` }
    })
  },

  routes: [
    { method: 'GET', path: '/track/version', handle: (req, v): Res => ({ title: 'So sánh version', body: versionPage(v, req.query), noRefresh: true }) },
    { method: 'GET', path: '/track/run/new', handle: (req, v): Res => ({ title: 'Ghi đợt so sánh', body: runForm(v, req.query, null), noRefresh: true }) },
    { method: 'GET', path: '/track/run/:id', handle: (req, v): Res => { const r = runOf(v, req.params.id); return r ? { title: r.name, body: runPage(v, r) } : notFound() } },
    { method: 'GET', path: '/track/run/:id/edit', handle: (req, v): Res => { const r = runOf(v, req.params.id); return r ? { title: `Sửa ${r.name}`, body: runForm(v, new URLSearchParams(), r), noRefresh: true } : notFound() } },
    { method: 'POST', path: '/track/run/save', handle: (req, v): Res => {
      const id = Number(req.form.get('id') ?? 0), old = id ? getRun(v.db, id) : null
      if (id && !old) return notFound()
      const { why, run } = readForm(req.form, fromVnInput, old)
      if (why) return { title: 'Chưa lưu', body: runForm(v, req.form, old, why), status: 400, noRefresh: true }
      const status = run.end_at != null && run.end_at <= v.now ? 'ended' : 'active'
      if (old) { updateRun(v.db, old.id, { ...run, status }); return { redirect: `/track/run/${old.id}` } }
      const nid = insertRun(v.db, { ...run, source: 'manual', exp_id: null, skey: null }, status, v.now, run.metric)
      return { redirect: nid ? `/track/run/${nid}` : '/track' }
    } },
    { method: 'POST', path: '/track/run/:id/confirm', handle: (req, v): Res => {
      const r = runOf(v, req.params.id)
      if (!r) return notFound()
      confirmRun(v.db, r.id, req.form.get('at') === 'alt' && r.alt_at ? r.alt_at : undefined)
      return { redirect: `/track/run/${r.id}` }
    } },
    { method: 'POST', path: '/track/run/:id/rc-times', handle: (req, v): Res => { useRcTimes(v.db, Number(req.params.id)); return { redirect: `/track/run/${Number(req.params.id)}` } } },
    // back to the suggestion that took its place (the next one, else the one before), not the top of a 30-item panel (TRK-5)
    { method: 'POST', path: '/track/run/:id/dismiss', handle: (req, v): Res => {
      const r = runOf(v, req.params.id)
      let to = '/track#goi-y'
      if (r?.status === 'suggested') {
        const o = suggestionOrder(listRuns(v.db, ['suggested'])), all = [...o.head, ...o.older], i = all.findIndex(x => x.id === r.id)
        const near = all[i + 1] ?? all[i - 1]
        if (near) to = `/track#sg-${near.id}`
        setStatus(v.db, r.id, 'dismissed')
      }
      return { redirect: to }
    } },
    { method: 'POST', path: '/track/run/:id/end', handle: (req, v): Res => {
      const r = runOf(v, req.params.id)
      if (r?.status === 'active') setStatus(v.db, r.id, 'ended', v.now)
      return { redirect: `/track/run/${req.params.id}` }
    } },
    // bản 1 links: the A/B book became runs (skey test:<id>), its form became the run form
    { method: 'GET', path: '/track/test/:id', handle: (req, v): Res => {
      const r = v.db.prepare('select id from track_runs where skey = ?').get(`test:${Number(req.params.id)}`) as { id: number } | undefined
      return r ? { redirect: `/track/run/${r.id}` } : notFound()
    } },
    { method: 'GET', path: '/track/new', handle: (req): Res => {
      const q = new URLSearchParams()
      const app = req.query.get('app'), arms = req.query.get('arms')
      if (app && APPS.some(a => a.key === app)) q.set('app', app)
      if (arms) q.set('arms', arms)
      return { redirect: `/track/run/new${q.size ? `?${q}` : ''}` }
    } },
  ],

  css: String.raw`
/* Theo dõi: the verdict (what the test concluded, as large as a figure) over the chart of the difference; a running test is a panel with that
   lead and a quiet side of facts, a suggestion is a row of a ledger. Cool is the instrument (the lead line and bar, a version), amber only the
   one primary button and the row you were sent back to; ok and bad only on a concluded verdict. */
.track-sub { font-size: var(--text-sm) }
.track-ci { font-size: var(--text-xs); color: var(--muted); font-variant-numeric: tabular-nums }
.track-acts { flex-wrap: wrap; gap: var(--space-xs) }
.track-acts form { display: contents }

/* source errors: one chip for the run, then a line per source */
.track-health { display: grid; gap: var(--space-xs) }
.track-errs { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-3xs); font-size: var(--text-sm); color: var(--ink-2) }
.track-errs .src { font-weight: 600; color: var(--ink) }

/* the verdict */
.track-verdict { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--space-3xs) var(--space-md); align-items: baseline }
.track-word { grid-column: 1; font-size: var(--text-xl); font-weight: 500; line-height: 1.2; letter-spacing: -0.02em; text-wrap: balance }
.track-word.ok { color: var(--good) } .track-word.bad { color: var(--bad) } .track-word.warn { color: var(--warn) }
.track-verdict > b { grid-column: 1; font-weight: 500; color: var(--ink-2) }
.track-verdict .track-mv { display: contents }
.track-verdict .delta { grid-column: 2; grid-row: 1; font-size: var(--text-xl); font-weight: 500; letter-spacing: -0.02em }
.track-verdict .track-ci { grid-column: 2; grid-row: 2 }
.track-verdict > .track-sub { grid-column: 1 / -1 }

/* a running test: the lead on one side, the facts of the run quietly on the other (two columns when the panel is wide) */
.track-card { container-type: inline-size }
.track-body { display: grid; gap: var(--space-md) var(--space-xl); align-items: start; min-width: 0 }
.track-main, .track-side { display: grid; gap: var(--space-sm); min-width: 0; align-content: start }
.track-side { border-top: 1px solid var(--rule); padding-top: var(--space-md) }
@container (min-width: 46rem) {
  .track-body { grid-template-columns: minmax(0, 3fr) minmax(0, 2fr) }
  .track-side { border-top: 0; padding-top: 0; border-left: 1px solid var(--rule); padding-left: var(--space-xl) }
}
.track-arms { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2xs) var(--space-md); font-size: var(--text-sm) }
.track-split { display: grid; gap: var(--space-xs) }
.track-split-lab { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--space-2xs) var(--space-md); font-size: var(--text-sm) }
.track-split-bar { position: relative; display: flex; height: 8px; border-radius: var(--radius-xs); overflow: hidden; background: var(--rule) }
.track-split-bar > span { display: block; height: 100% }
.track-split-bar > span + span { border-left: 2px solid var(--paper-2) }
.track-split .ta { background: var(--c-ma28) }
.track-split .tb { background: var(--cool) }
.track-split .track-exp { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: var(--paper-2) }
.track-srm { display: flex; align-items: baseline; gap: var(--space-xs); font-size: var(--text-sm) }
.track-srm > :first-child { flex-shrink: 0; white-space: nowrap }
.track-srm > span:last-child { min-width: 0; overflow-wrap: anywhere }

/* the difference chart: a row per metric, the bar on one axis around 0 (see forest() in view.ts). Narrow: the label and the value over
   the bar; wide (the list's own width, not the screen's): label, bar, value, interval, call in one line */
.track-forest { list-style: none; margin: 0; padding: 0; display: grid; container-type: inline-size; min-width: 0 }
.track-forest > li { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "l d" "x x" "i c"; gap: var(--space-3xs) var(--space-sm); align-items: baseline;
  padding: var(--space-xs) 0; border-top: 1px solid var(--rule); min-width: 0; font-variant-numeric: tabular-nums }
.track-forest > li.barrow, .track-forest > li.track-axis { display: block; border-top: 0 }
.track-forest > li.barrow { padding: var(--space-xs) 0 var(--space-sm) }
.track-forest > li.track-axis { padding: 0 }
.track-axis-x { display: flex; justify-content: space-between; font-size: var(--text-xs); color: var(--muted) }
.track-fl, .track-ml { grid-area: l; font-size: var(--text-sm); min-width: 0 }
.track-fd { grid-area: d; justify-self: end; text-align: right }
.track-forest .track-ci { grid-area: i }
.track-mc { grid-area: c; justify-self: end; font-size: var(--text-sm); text-align: right }
.track-forest .track-fx { grid-area: x; align-self: center }
@container (min-width: 40rem) {
  .track-forest.no-call > li { grid-template-columns: minmax(8rem, 16rem) minmax(10rem, 1fr) 4.5rem minmax(0, 13rem); grid-template-areas: "l x d i"; align-items: center; gap: var(--space-sm) }
  .track-forest.no-call > li.track-axis { display: grid }
  .track-forest.no-call .track-axis-x { grid-area: x }
}
@container (min-width: 64rem) { /* the card has a call column too, and its main column is narrow: wide only when it is really wide */
  .track-forest.is-card > li { grid-template-columns: minmax(8rem, 14rem) minmax(10rem, 1fr) 4.5rem minmax(0, 11rem) minmax(0, 9rem); grid-template-areas: "l x d i c"; align-items: center; gap: var(--space-sm) }
  .track-forest.is-card > li.barrow, .track-forest.is-card > li.track-axis { display: grid }
  .track-forest.is-card .track-axis-x { grid-area: x }
}
.track-fx { display: block; position: relative; height: 18px; min-width: 0 }
.track-f0 { position: absolute; left: 50%; top: -4px; bottom: -4px; width: 1px; background: var(--rule-2) }
.track-fci { position: absolute; top: 50%; height: 2px; transform: translateY(-50%); background: var(--c-ma28) }
.track-fpt { position: absolute; top: 50%; width: 10px; height: 10px; transform: translate(-50%, -50%); border-radius: 50%; background: var(--c-ma28); border: 2px solid var(--paper-2) }
.track-fpt.out { background: var(--paper-2); border-color: var(--c-ma28) } /* past the axis: the number beside it is the value */
.track-fx.lead .track-f0 { background: var(--ink-2) }
.track-fx.lead .track-fci { height: 4px; background: var(--cool) }
.track-fx.lead .track-fpt { width: 16px; height: 16px; background: var(--cool) }
.track-fx.lead .track-fpt.out { background: var(--paper-2); border-color: var(--cool) }
.track-fx.lead .track-fci.ok, .track-fx.lead .track-fpt.ok { background: var(--good) }
.track-fx.lead .track-fci.bad, .track-fx.lead .track-fpt.bad { background: var(--bad) }
.track-fx.lead .track-fpt.out.ok { background: var(--paper-2); border-color: var(--good) } .track-fx.lead .track-fpt.out.bad { background: var(--paper-2); border-color: var(--bad) }

/* suggestions: a ledger (what it is, the two arms, when, the way on); "Xác nhận" is the next step and keeps its outline, the rest are quiet text */
.track-suggest { container-type: inline-size }
.track-sugg > li { display: grid; gap: var(--space-2xs) var(--space-md); align-items: start }
.track-sg-id { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-3xs) var(--space-xs); min-width: 0 }
.track-sg-id b { font-weight: 500 }
.track-sg-meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2xs) var(--space-lg); font-size: var(--text-sm); min-width: 0 }
.track-sg-arms { display: flex; flex-wrap: wrap; gap: var(--space-2xs) var(--space-md) }
.track-sg-when { display: flex; flex-wrap: wrap; gap: var(--space-3xs) var(--space-md); color: var(--ink-2) }
.track-sg-note { margin: 0 }
@container (min-width: 48rem) {
  .track-sugg > li { grid-template-columns: minmax(0, 1fr) auto }
  .track-sg-id, .track-sg-meta, .track-sg-note { grid-column: 1 }
  .track-sugg .track-acts { grid-column: 2; grid-row: 1 / span 3; align-self: center; justify-content: flex-end }
}
.track-sugg .track-acts button:not(.go), .track-sugg .track-acts .btn { background: transparent; border-color: transparent; color: var(--ink-2); min-height: 32px; padding: 0 var(--space-xs);
  text-decoration: underline; text-decoration-color: var(--rule-2); text-decoration-thickness: 1.5px; text-underline-offset: 3px }
.track-sugg .track-acts button.danger { color: var(--bad) }
@media (hover: hover) { .track-sugg .track-acts button:not(.go):hover, .track-sugg .track-acts .btn:hover { background: var(--paper-3); border-color: transparent; color: var(--ink); text-decoration-color: var(--accent) } }
@media (pointer: coarse) { .track-sugg .track-acts button:not(.go), .track-sugg .track-acts .btn { min-height: 44px } }
/* where "Bỏ" sends you back to: the row you land on is the current place, so amber */
.track-sugg > li:target { background: var(--accent-soft); margin-inline: calc(-1 * var(--space-sm)); padding-inline: var(--space-sm); border-radius: var(--radius-inner) }
.track-more { margin-top: var(--space-xs); border-top: 1px solid var(--rule); padding-top: var(--space-xs) }
.track-more > summary { min-height: 44px; display: flex; align-items: center }
.track-more h3 { margin-top: var(--space-sm) }

/* the other panel: concluded runs as a ledger, then the way to the rest */
.track-other { container-type: inline-size }
.track-done > li { display: grid; gap: var(--space-3xs) var(--space-md); align-items: baseline }
.track-done > li > span { font-size: var(--text-sm); color: var(--muted) }
@container (min-width: 36rem) { .track-done > li { grid-template-columns: minmax(0, 1.4fr) minmax(0, 0.8fr) minmax(0, 1.6fr) } }

/* timeline: 30 days a row per app; versions are the cool marks, the rest neutral; a run is a bar you can open */
.track-timeline { --track-lane: 22px }
@media (pointer: coarse) { .track-timeline { --track-lane: 48px } } /* a bar is a link: 44px high under a finger (the lane less its 4px gap) */
.track-tl { display: grid; gap: var(--space-xs); min-width: 0 }
.track-tl-axis { position: relative; height: 1.25rem; margin-left: 5.5rem; font-size: var(--text-xs); color: var(--muted) }
.track-tl-axis span { position: absolute; transform: translateX(-50%); white-space: nowrap; font-variant-numeric: tabular-nums }
.track-tl-axis span.end { transform: translateX(-100%) }
@media (max-width: 39.99rem) { .track-tl-axis span.odd { display: none } .track-tl-row { grid-template-columns: 4.5rem minmax(0, 1fr) } .track-tl-axis { margin-left: 4.5rem } }
.track-tl-row { display: grid; grid-template-columns: 5.5rem minmax(0, 1fr); align-items: start; border-top: 1px solid var(--rule); padding-top: var(--space-xs) }
.track-tl-name { font-size: var(--text-sm); font-weight: 500; padding-top: var(--space-3xs); overflow-wrap: anywhere }
.track-tl-lane { position: relative; min-width: 0; display: grid; gap: var(--space-2xs) }
.track-tl-marks { position: relative; height: 14px }
.track-tl-marks::before { content: ""; position: absolute; left: 0; right: 0; top: 50%; height: 1px; background: var(--rule-2) }
.track-mk { position: absolute; top: 50%; width: 10px; height: 10px; transform: translate(-50%, -50%); display: inline-block }
.track-mk.ver { background: var(--cool); transform: translate(-50%, -50%) rotate(45deg); width: 8px; height: 8px }
.track-mk.roll { background: var(--paper-2); border: 2px solid var(--cool); transform: translate(-50%, -50%) rotate(45deg); width: 8px; height: 8px }
.track-mk.lbl { width: 2px; height: 14px; background: var(--ink-2) }
.track-mk.ab { width: 0; height: 0; background: none; border-left: 5px solid transparent; border-right: 5px solid transparent; border-bottom: 9px solid var(--ink-2) }
.track-mk.abend { width: 0; height: 0; background: none; border-left: 5px solid transparent; border-right: 5px solid transparent; border-top: 9px solid var(--ink-2) }
.track-tl-legend .track-mk { position: static; margin: 0 var(--space-xs) 0 0; vertical-align: middle; transform: none }
.track-tl-legend .track-mk.ver, .track-tl-legend .track-mk.roll { transform: rotate(45deg) }
.track-tl-bars { position: relative }
.track-bar { position: absolute; height: calc(var(--track-lane) - 4px); border-radius: var(--radius-xs); background: var(--paper-3); border: 1px solid var(--rule-2); color: var(--ink); font-size: var(--text-xs);
  line-height: calc(var(--track-lane) - 6px); text-decoration: none; overflow: hidden; min-width: 6px }
.track-bar span { display: block; padding: 0 var(--space-2xs); white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.track-bar.s-active { background: var(--cool-soft); border-color: var(--cool) }
.track-bar:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px }
.track-bar-key { display: inline-block; width: 16px; height: 8px; border-radius: var(--radius-xs); margin-right: var(--space-2xs); vertical-align: middle }
.track-bar-key.s-active { background: var(--cool-soft); border: 1px solid var(--cool) }
.track-tl-legend { margin-top: var(--space-xs) }
.track-recent ul, .track-recent-open ul { margin: var(--space-xs) 0 0; padding-left: var(--space-md); display: grid; gap: var(--space-2xs); font-size: var(--text-sm) }
/* a phone gets the list open, wider screens the folded one (see timeline()) */
.track-recent { display: none }
@media (min-width: 40rem) { .track-recent { display: block } .track-recent-open { display: none } }

/* run page: the charts of a group (its arms): the lead arm B is the cool solid line, A is neutral and dashed, one lead heavier than the rest */
.track-xy { height: 13rem }
.track-xy .bigchart { grid-template-columns: 3.25rem minmax(0, 1fr) 6.5rem } /* end labels: "B 0,0606 US$" */
.track-xy path.ta { stroke: var(--ink-2); stroke-width: 1.5; fill: none; stroke-dasharray: 5 3; stroke-linejoin: round }
.track-xy path.tb, .track-xy path.t0 { stroke: var(--cool); stroke-width: 2.5; fill: none; stroke-linejoin: round }
.track-xy path.t1 { stroke: var(--ink-2); stroke-width: 1.5; fill: none; stroke-dasharray: 5 3 }
.track-xy path.t2 { stroke: var(--c-ma28); stroke-width: 1.5; fill: none; stroke-dasharray: 2 3 }
.track-xy path.t3, .track-xy path.t4, .track-xy path.t5 { stroke: var(--c-raw); stroke-width: 1.5; fill: none }
.track-xy .bc-dot.ta, .track-xy .bc-dot.t1 { background: var(--ink-2) }
.track-xy .bc-dot.t2, .track-xy .bc-dot.t3, .track-xy .bc-dot.t4, .track-xy .bc-dot.t5 { background: var(--c-raw) }
.track-xy .mark { stroke: var(--ink-2); stroke-width: 1; stroke-dasharray: 3 3 }
.track-xy .xy-mark { position: absolute; top: var(--space-3xs); margin-left: var(--space-2xs); color: var(--ink-2); white-space: nowrap }
.track-xy .xy-mark.right { transform: translateX(-100%); margin-left: calc(-1 * var(--space-2xs)) }
/* legend keys without a gradient: a dashed line is a dashed border */
.track-result .legend i, .track-curve .legend i { height: 0; background: none; border-top: 2px solid var(--c-raw); border-radius: 0 }
.track-result .legend i.ta, .track-curve .legend i.ta, .track-result .legend i.t1 { border-top: 2px dashed var(--ink-2) }
.track-result .legend i.tb, .track-curve .legend i.tb, .track-result .legend i.t0 { border-top-color: var(--cool); border-top-width: 3px }
.track-result .legend i.t2 { border-top: 2px dotted var(--c-ma28) }
.track-how { margin: 0; padding-left: var(--space-md); display: grid; gap: var(--space-xs); font-size: var(--text-sm); max-width: 75ch }
/* the method's own panel is wide on a big screen: its nine points flow into columns of a readable measure instead of one 75ch strip */
.track-method-panel .track-how { display: block; max-width: none; columns: 30rem; column-gap: var(--space-xl) }
.track-method-panel .track-how > li { break-inside: avoid; margin-bottom: var(--space-xs) }
.track-how code, .track-method code { font-size: var(--text-xs) }
.track-days table { margin-top: var(--space-xs) }

/* B against A in a table (the full figures): six columns in a wide box (from 54rem), two lines a metric in a narrow one */
.track-cmp { container-type: inline-size; min-width: 0; overflow-x: auto } /* a table that still does not fit scrolls instead of being cut at the screen edge (TRK-4) */
.track-cmp tbody th { font-weight: 500; white-space: normal; min-width: 9rem }
.track-n { display: block; font-size: var(--text-xs); color: var(--muted) }
.track-ev { font-size: var(--text-xs); color: var(--muted) }
.track-ev .track-hw { display: block }
@container (max-width: 53.99rem) { /* the six columns need ~53rem: at 820 the box is 46rem and the last column ran off the screen */
  .track-cmp table, .track-cmp tbody { display: block }
  .track-cmp thead { display: none }
  .track-cmp tr { display: grid; grid-template-columns: auto auto auto minmax(0, 1fr) auto; align-items: baseline; gap: var(--space-2xs) var(--space-xs); padding: var(--space-sm) 0; border-top: 1px solid var(--rule) }
  .track-cmp tr:first-child { border-top: 0; padding-top: var(--space-2xs) }
  .track-cmp tr > * { display: block; padding: 0; border: 0; background: none; text-align: left }
  .track-cmp tbody th { grid-column: 1 / 5; grid-row: 1; min-width: 0 }
  .track-cmp .track-call { grid-column: 5; grid-row: 1; justify-self: end }
  .track-cmp .track-a { grid-column: 1; grid-row: 2 }
  .track-cmp .track-b { grid-column: 2; grid-row: 2 }
  .track-cmp .track-a::before, .track-cmp .track-b::before { color: var(--muted) }
  .track-cmp .track-a::before { content: "A " } .track-cmp .track-b::before { content: "B " }
  .track-cmp .track-lift { grid-column: 3; grid-row: 2 }
  .track-cmp .track-ev { grid-column: 1 / 6; grid-row: 3; white-space: normal }
  .track-cmp .track-n { display: none }
}

/* forms, version page, notes */
.track-pair { display: flex; flex-wrap: wrap; gap: var(--space-2xs) var(--space-lg); font-size: var(--text-sm) }
.track-note { white-space: pre-wrap; overflow-wrap: anywhere }
.track-method { font-size: var(--text-sm); padding-top: var(--space-xs); border-top: 1px solid var(--rule) }
.track-method p + p { margin-top: var(--space-xs) }
.track-method .track-how { margin-top: var(--space-xs) }
.track-fields { grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); align-items: end; gap: var(--space-sm) var(--space-md) }
.track-fields label { display: grid; gap: var(--space-2xs) }
/* the shared stylesheet styles type=date but not datetime-local: the same field */
.track-fields input[type=datetime-local] { font: inherit; font-size: max(16px, var(--text-md)); color: var(--ink); background: var(--paper-3); border: 1px solid var(--control); border-radius: var(--radius-inner);
  padding: 0 var(--space-sm); min-height: var(--control-h); width: 100% }
@media (pointer: fine) { .track-fields input[type=datetime-local] { font-size: var(--text-sm) } }
@media (pointer: coarse) { .track-fields input[type=datetime-local] { min-height: 44px } }
@media (hover: hover) { .track-fields input[type=datetime-local]:hover { border-color: var(--muted) } }
.track-fields input[type=datetime-local]:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px }
.track-fields .track-full, .track-new .track-fields button { grid-column: 1 / -1 }
/* a long RC condition (AB_NativeCollap_Close_1103) wraps instead of widening the overview at 360 px */
.track-aside .kv dd { white-space: normal; min-width: 0; overflow-wrap: anywhere }
.track-aside .tag { white-space: normal; max-width: 100%; overflow-wrap: anywhere }

/* board: a lone running test, the form's aside and the method take the row; no hole at any column count */
.track-solo { grid-column: 1 / -1 }
@media (min-width: 48rem) and (max-width: 79.99rem) { .track-aside, .track-other, .track-method-panel { grid-column: 1 / -1 } }
@media (min-width: 120rem) { .track-result, .track-method-panel, .track-suggest { grid-column: span 3 } }
`,
}
