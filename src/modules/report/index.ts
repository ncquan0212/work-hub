// C · Report: daily numbers per app from Databuckets (+ Crashlytics per day), stored in SQLite, with
// MA7/MA28 computed here (Databuckets has no window functions). Runs once a day; `npm run report:backfill`
// fills the past 35 days once. Owner rules: UTC days, 4 Databuckets calls a day for this module
// (Theo dõi uses the other 2 of the 6 the owner accepted).
import { existsSync } from 'node:fs'
import { APPS, rcKeyPath } from '../../config.ts'
import { ago, board, boardHead, ddmm, empty, esc, num, pill, plainError, section } from '../../core/html.ts'
import { NotConfigured, type Alert, type Module, type View } from '../../core/types.ts'
import { summary } from '../../lib/crashlytics.ts'
import { runEql } from '../../lib/databuckets.ts'
import { getJson, serviceAccountProject, serviceAccountToken } from '../../lib/google.ts'
import { movingAvg, outlier, ptValue, type Pt } from '../../lib/stats.ts'
import { bigChart, lineChart, sparkline, type Marker } from '../../lib/svg.ts'
import { axisUnit, COHORT, cohortPoint, fmtUnit, GROUP_LABEL, METRICS, metricsFor, point, type CohortDef, type MetricDef } from './metrics.ts'
import { addDays, COLS, cohortQueries, eql, formatQueries, toCohort, toFacts, utcDay, type Fact } from './queries.ts'
import { initStore, lastDay, loadCohort, loadEvents, loadFacts, saveCohort, saveEvents, saveFacts } from './store.ts'

const DAY = 86_400_000
const WINDOW = 90 // days shown on charts
// daily cohort pull: 4 buckets × 4 apps × 31 rd × 2 events = 992 rows, just under the 1,000-row cap;
// a 5th app splits it per app pair (cohortQueries)
const RDS_DAILY = Array.from({ length: 31 }, (_, i) => i)

type Run = { name: string; ok: boolean; ms: number; facts?: number; error?: string }
export type ReportData = { runs: Run[] }

// ───────────── collecting ─────────────

/** Crash-free / ANR for whole UTC days, `days` complete days back from yesterday. */
export async function crashDays(db: Parameters<typeof saveFacts>[0], now: number, days: number, signal: AbortSignal) {
  const facts: Fact[] = []
  const today = Date.parse(utcDay(now) + 'T00:00:00Z')
  for (const a of APPS.filter(x => x.appId)) {
    for (let i = 1; i <= days; i++) {
      const start = today - i * DAY, s = await summary(a.appId!, start, start + DAY, signal)
      if (!s.totalUsers) continue
      const day = utcDay(start)
      facts.push({ app: a.key, day, key: 'crash.total', value: s.totalUsers }, { app: a.key, day, key: 'crash.users', value: s.crashUsers },
        { app: a.key, day, key: 'anr.users', value: s.anrUsers })
    }
  }
  saveFacts(db, facts)
  return facts.length
}

/** Remote Config publish days, as chart markers. */
async function rcEvents(db: Parameters<typeof saveFacts>[0], signal: AbortSignal) {
  let n = 0
  for (const a of APPS) {
    const file = rcKeyPath(a)
    if (!file || !existsSync(file)) continue // no RC key on this machine: that app gets no RC markers, the run goes on
    const j = await getJson(`https://firebaseremoteconfig.googleapis.com/v1/projects/${serviceAccountProject(file)}/remoteConfig:listVersions?pageSize=100`, await serviceAccountToken(file), signal)
    const ev = (j.versions ?? []).map((v: any) => ({ app: a.key, day: utcDay(Date.parse(v.updateTime)), kind: 'rc', label: `RC v${v.versionNumber}` }))
    saveEvents(db, ev); n += ev.length
  }
  return n
}

async function step(runs: Run[], name: string, signal: AbortSignal, f: () => Promise<number>, fresh = false) {
  const t = Date.now()
  try { runs.push({ name, ok: true, ms: Date.now() - t, facts: await f() }); runs.at(-1)!.ms = Date.now() - t } catch (e) {
    if (signal.aborted) throw e
    // a source this copy has not set up (no Firebase login…) is noted on the step, not a failed run; once the report
    // has numbers it is a failure: the source worked and was lost (review 11/11)
    runs.push({ name, ok: e instanceof NotConfigured && fresh, ms: Date.now() - t, error: (e as Error).message })
  }
}

// ───────────── reading ─────────────

type Series = { days: string[]; pts: Pt[]; values: (number | null)[]; ma7: (number | null)[]; ma28: (number | null)[] }

function daysUpTo(last: string, n: number) { return Array.from({ length: n }, (_, i) => addDays(last, i - n + 1)) }

/** How many days the app has stored, its first day to `last`. */
function storedDays(db: Parameters<typeof lastDay>[0], app: string, last: string) {
  const first = (db.prepare(`select min(day) d from report_facts where app = ? and key = 'session_start.users'`).get(app) as { d: string | null }).d ?? last
  return Math.max(2, Math.round((Date.parse(last) - Date.parse(first)) / DAY) + 1)
}

/** Chart window: up to WINDOW days ending at `last`, starting no earlier than the app's first stored day. */
function windowDays(db: Parameters<typeof lastDay>[0], app: string, last: string) {
  return daysUpTo(last, Math.min(WINDOW, storedDays(db, app, last)))
}

function series(m: MetricDef, facts: Map<string, Map<string, number>>, days: string[]): Series {
  const pts = days.map(d => point(m, facts.get(d)))
  return { days, pts, values: pts.map(ptValue), ma7: movingAvg(pts, 7), ma28: movingAvg(pts, 28) }
}

function cohortSeries(d: CohortDef, cells: Map<string, Map<number, { users: number; rev: number }>>, last: string, days: string[], facts: Map<string, Map<string, number>>): Series {
  const pts = days.map(c => cohortPoint(d, c, facts.get(c)?.get('first_open.users'), cells.get(c), last))
  return { days, pts, values: pts.map(ptValue), ma7: movingAvg(pts, 7), ma28: movingAvg(pts, 28) }
}

/** Latest value, the MA7 that ended the day before (`base`: what the arrow is measured against, not the `ma7` shown
 *  beside the figure, which includes today), and the same weekday a week earlier. */
function headline(s: Series) {
  const i = s.values.findLastIndex(v => v != null)
  if (i < 0) return null
  const v = s.values[i]!, base = s.ma7[i - 1] ?? null, week = s.values[i - 7] ?? null
  return { day: s.days[i], v, ma7: s.ma7[i], base, vsMa7: base ? v / base - 1 : null, weekDay: s.days[i - 7] as string | undefined, vsWeek: week ? v / week - 1 : null }
}

const BETTER_DOWN = new Set(['anr'])
function delta(x: number | null, id: string, label: string) {
  if (x == null || !Number.isFinite(x)) return ''
  const good = BETTER_DOWN.has(id) ? x < 0 : x > 0
  const tone = Math.abs(x) < 0.02 ? 'muted' : good ? 'ok-t' : 'bad-t'
  const pct = Math.abs(x * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1, minimumFractionDigits: 1 })
  const flat = Math.abs(x * 100) < 0.05 // shows as 0,0%: an arrow on it claims a direction the number does not have
  return `<span class="delta ${tone}">${flat ? '' : x > 0 ? '▲' : '▼'}${pct}%</span>${label ? ` <span class="muted">${esc(label)}</span>` : ''}`
}

function appSummary(v: View, app: string) {
  const last = lastDay(v.db, app)
  if (!last) return null
  const days = daysUpTo(last, 60), facts = loadFacts(v.db, app, days[0])
  const key = METRICS.filter(m => m.key).map(m => ({ m, s: series(m, facts, days) }))
  const { cells, last: cl } = loadCohort(v.db, app, addDays(last, -60))
  const d1 = cohortSeries(COHORT.find(c => c.id === 'd1')!, cells, cl, daysUpTo(last, 60), facts)
  return { last, key, d1 }
}

// ───────────── rendering ─────────────

/** One metric as one panel on the detail board: name and day, the figure with its MA7, both deltas, the
 *  chart, then the definition and the 14-day table. Heads line up across a row, so the note goes last. */
/** The figure with its MA7, then both deltas (a cohort has no week-ago one). */
function figure(s: Series, unit: MetricDef['unit'], id: string, cohort: boolean) {
  const h = headline(s)
  if (!h) return '<p class="empty">Chưa có số.</p>'
  // the arrow is measured against the MA7 of the day BEFORE; "MA7" beside the figure includes today, so say which one it is
  const deltas = [delta(h.vsMa7, id, `so với MA7 hôm trước ${fmtUnit(unit, h.base)}`), cohort ? '' : delta(h.vsWeek, id, h.weekDay ? `so với tuần trước, ${ddmm(h.weekDay)}` : 'so với tuần trước')].filter(Boolean).map(x => `<span>${x}</span>`).join('')
  return `<div class="report-fig"><span class="fig">${esc(fmtUnit(unit, h.v))}</span>${h.ma7 != null ? `<span class="muted">MA7 ${esc(fmtUnit(unit, h.ma7))}</span>` : ''}</div>
    ${deltas ? `<div class="report-deltas">${deltas}</div>` : ''}`
}

/** Days with no number between the first and the last one that has (a day not reached yet at either end is not missing).
 *  The lines break there, and the MA7 stays broken for days after, as it needs 6 of 7 days: say so, or it reads as lost data
 *  (`why`: the reason too, once, on the page of one chart; 11 cards a page would each repeat it). */
function gapNote(s: Series, why = false) {
  const a = s.values.findIndex(v => v != null), b = s.values.findLastIndex(v => v != null)
  const miss = s.days.filter((_, i) => i > a && i < b && s.values[i] == null)
  if (!miss.length) return ''
  return `Thiếu số: ${miss.slice(0, 6).map(ddmm).join(', ')}${miss.length > 6 ? ` và ${miss.length - 6} ngày nữa` : ''}.${why ? ' Đường đứt ở đó; MA7 đứt lâu hơn vì cần có số của 6 trong 7 ngày.' : ''}`
}

const chartSeries = (s: Series, cohort: boolean) => [{ label: cohort ? 'theo ngày cài' : 'theo ngày', cls: 'raw' as const, values: s.values }, { label: 'MA7', cls: 's1' as const, values: s.ma7 }, { label: 'MA28', cls: 's2' as const, values: s.ma28 }]

/** The day-by-day table, newest first. */
function dayTable(s: Series, unit: MetricDef['unit'], cohort: boolean, max: number) {
  const rows = s.days.map((d, i) => ({ d, i })).filter(x => s.values[x.i] != null).slice(-max).reverse()
    .map(({ d, i }) => `<tr><td>${esc(ddmm(d))}</td><td class="num">${esc(fmtUnit(unit, s.values[i]))}</td><td class="num">${esc(fmtUnit(unit, s.ma7[i]))}</td><td class="num">${esc(fmtUnit(unit, s.ma28[i]))}</td></tr>`)
  return rows.length ? `<details><summary>Bảng ${rows.length} ngày</summary><div class="scroll"><table><thead><tr><th>${cohort ? 'Ngày cài' : 'Ngày'}</th><th class="num">Giá trị</th><th class="num">MA7</th><th class="num">MA28</th></tr></thead><tbody>${rows.join('')}</tbody></table></div></details>` : ''
}

const zoomHref = (app: string, id: string) => `/report/app/${encodeURIComponent(app)}/chart/${encodeURIComponent(id)}`

function chartCard(app: string, title: string, unit: MetricDef['unit'], s: Series, id: string, note = '', markers: Marker[] = [], cohort = false) {
  const h = headline(s), gap = gapNote(s)
  const chart = lineChart({ title, days: s.days, fmt: x => fmtUnit(unit, x), axisFmt: (x, hi, step) => axisUnit(unit, x, hi, step), markers, series: chartSeries(s, cohort) })
  // the chart itself opens the zoom too (a tap on a phone); the "Phóng to" link is the one keyboards and readers get
  const zoom = `<a class="report-zoom-link" href="${esc(zoomHref(app, id))}" tabindex="-1" aria-hidden="true">${chart}</a>`
  // the figure and its two arrows are one reading line (side by side where the cell is wide); the cell around the card is a seam of its group
  return section(title, `<div class="report-read">${figure(s, unit, id, cohort)}</div>${zoom}${note ? `<p class="report-note">${esc(note)}</p>` : ''}${gap ? `<p class="report-note">${esc(gap)}</p>` : ''}${dayTable(s, unit, cohort, 14)}`, '', `report-${id}`,
    { cls: 'report-chart', act: `${h ? `<span class="muted">${cohort ? 'cài ' : ''}${esc(ddmm(h.day))}</span> ` : ''}<a href="${esc(zoomHref(app, id))}" aria-label="Phóng to ${esc(title)}">Phóng to</a>` })
}

const RANGES = [14, 30, 90, 180]

/** One chart on a page of its own, filling the screen (owner 2026-11-09): back to the app, any range from 14 days to
 *  everything stored. MA7 and MA28 run over 27 days more than are shown, so both lines reach the left edge. */
function zoomPage(v: View, app: string, id: string, range: string | null) {
  const a = APPS.find(x => x.key === app), last = lastDay(v.db, app)
  const m = metricsFor(app).find(x => x.id === id), c = m ? undefined : COHORT.find(x => x.id === id)
  if (!a || !last || !(m || c)) return null
  const all = storedDays(v.db, app, last)
  const n = range === 'all' ? all : RANGES.includes(Number(range)) ? Math.min(Number(range), all) : Math.min(WINDOW, all)
  const ext = daysUpTo(last, n + 27), facts = loadFacts(v.db, app, ext[0])
  const full = m ? series(m, facts, ext) : (({ cells, last: cl }) => cohortSeries(c!, cells, cl, ext, facts))(loadCohort(v.db, app, ext[0]))
  const s: Series = { days: full.days.slice(-n), pts: full.pts.slice(-n), values: full.values.slice(-n), ma7: full.ma7.slice(-n), ma28: full.ma28.slice(-n) }
  const def = (m ?? c)!, cohort = !m, unit = def.unit
  const markers = cohort ? [] : markersFor(v, app, s.days[0])
  const chip = (d: string, label: string, on: boolean) => `<a href="${esc(zoomHref(app, id))}?d=${d}"${on ? ' aria-current="page"' : ''}>${label}</a>`
  const chips = [...RANGES.filter(r => r < all).map(r => chip(String(r), `${r} ngày`, n === r)), chip('all', 'Tất cả', n === all)].join('')
  const h = headline(s)
  const head = `<div class="report-zoom-head"><a class="report-zoom-back btn ghost" href="/report/app/${esc(app)}#report-${esc(id)}">${esc(a.name)}</a>
    <h1>${esc(def.label)}</h1>${h ? `<span class="muted">${cohort ? 'cài ' : 'đến '}${esc(ddmm(h.day))}</span>` : ''}
    <nav class="report-apps report-range" aria-label="Khoảng ngày">${chips}</nav></div>`
  const chart = bigChart({ title: `${def.label} ${a.name}, ${n} ngày`, days: s.days, fmt: x => fmtUnit(unit, x), axisFmt: (x, hi, step) => axisUnit(unit, x, hi, step), markers, series: chartSeries(s, cohort) })
  // newest first, and none after the chart's last day (the Theo dõi releases can be a day ahead of the stored numbers)
  const listed = markers.filter(x => x.day <= s.days.at(-1)!).sort((a, b) => b.day.localeCompare(a.day))
  // which line is which belongs on the first screen, right under the figure, with what the ticks under the axis are
  const key = `<div class="report-zoom-key"><div class="legend">${chartSeries(s, cohort).map(x => `<span><i class="${x.cls}"></i>${esc(x.label)}</span>`).join('')}</div>${listed.length ? '<span>Vạch dưới trục: ngày publish RC hoặc ra bản mới</span>' : ''}</div>`
  const marks = listed.length ? `<h2>Mốc trong khoảng này</h2><ul class="list">${listed.map(x => `<li><span class="muted">${esc(ddmm(x.day))}</span> ${esc(x.label)}</li>`).join('')}</ul>` : ''
  const note = 'note' in def && def.note ? `<p class="report-note">${esc(def.note)}</p>` : ''
  const gaps = gapNote(s, true), gap = gaps ? `<p class="report-note">${esc(gaps)}</p>` : ''
  return `<div class="report-zoom"><div class="report-zoom-screen">${head}<div class="report-zoom-fig">${figure(s, unit, id, cohort)}</div>${key}<div class="report-zoom-chart">${chart}</div></div>
    <div class="report-zoom-more"><p class="report-note">Ngày UTC. <span class="report-hover">Rê chuột lên biểu đồ để xem số từng ngày. </span>Số từng ngày có ở bảng dưới.</p>${note}${gap}${marks}${dayTable(s, unit, cohort, n)}</div></div>`
}

function markersFor(v: View, app: string, from: string): Marker[] {
  const byDay = new Map<string, string[]>()
  for (const e of loadEvents(v.db, app, from)) byDay.set(e.day, [...(byDay.get(e.day) ?? []), e.label])
  // soft dependency: release markers published by the Theo dõi module, if it is installed
  for (const r of v.slot<{ releases?: { app: string; day: string; version: string }[] }>('track')?.data?.releases ?? [])
    if (r.app === app && r.day >= from) byDay.set(r.day, [...(byDay.get(r.day) ?? []), `bản ${r.version} vượt 1% user mới`])
  return [...byDay].map(([day, labels]) => ({ day, label: labels.length > 4 ? `${labels.slice(0, 4).join(', ')} +${labels.length - 4}` : labels.join(', ') }))
}

/** Spans on a 12-column track for the `n` cards of a group where the board has `max` columns. The columns are balanced
 *  (rows = ceil(n / max), columns = ceil(n / rows): 4 cards are 2×2 at 3 columns, not 3 + 1), and the last row's cards share
 *  the row between them, so no row ends in a hole (audit DASH-14). 12 divides by 1 to 4. */
export function spans(n: number, max: number) {
  const cols = Math.ceil(n / Math.ceil(n / max)), tail = n % cols || cols
  return Array.from({ length: n }, (_, i) => 12 / (i >= n - tail ? tail : cols))
}

/** The cards of one group in a grid of their own, each cell carrying its span at 2, 3 and 4 board columns (--s2, --s3, --s4). */
function cardGrid(cards: string[]) {
  const [s2, s3, s4] = [2, 3, 4].map(m => spans(cards.length, m))
  return `<div class="report-cards seam">${cards.map((c, i) => `<div class="report-cell" style="--s2:${s2[i]};--s3:${s3[i]};--s4:${s4[i]}">${c}</div>`).join('')}</div>`
}

const groupId = (g: string) => `report-grp-${g}`
/** A heading row the jump chips point at. */
const head = (g: string, title: string, note = '') => boardHead(title, note).replace('class="board-head"', `class="board-head" id="${groupId(g)}"`)

/** Detail page: app tabs, a row of chips that jump to a group (the page is 46 charts long), one line on how to read the
 *  charts, then one board: a heading row per metric group and its charts in a balanced grid. */
function detailPage(v: View, app: string) {
  const a = APPS.find(x => x.key === app)!
  const last = lastDay(v.db, app)
  const nav = `<nav class="report-apps" aria-label="App">${APPS.map(x => `<a href="/report/app/${esc(x.key)}"${x.key === app ? ' aria-current="page"' : ''}>${esc(x.name)}</a>`).join('')}</nav>`
  if (!last) return `<div class="report-page">${nav}${board(section(a.name, '<p class="empty">Chưa có số. Report chạy mỗi ngày lúc 07:05, hoặc chạy <code>npm run report:backfill</code> để nạp 35 ngày.</p>', '', '', { span: 'all' }))}</div>`
  const days = windowDays(v.db, app, last), facts = loadFacts(v.db, app, days[0]), markers = markersFor(v, app, days[0])
  const group = (g: MetricDef['group']) => {
    const cards = metricsFor(app).filter(m => m.group === g).map(m => ({ m, s: series(m, facts, days) })).filter(x => x.s.values.some(y => y != null))
    const card = (x: (typeof cards)[number]) => chartCard(app, x.m.label, x.m.unit, x.s, x.m.id, x.m.note, markers)
    if (g !== 'ads') return cards.length ? head(g, GROUP_LABEL[g]) + cardGrid(cards.map(card)) : ''
    // Ads: the three overall charts, then the 15 per-format ones folded away (closed: a third of the page, rarely what the owner came for)
    const all = cards.filter(x => x.m.base !== 'fmt._ran'), fmt = cards.filter(x => x.m.base === 'fmt._ran')
    const fold = fmt.length ? `<details class="report-fold"${all.length ? '' : ` id="${groupId('ads')}"`}><summary><h2>Ads theo format</h2><span class="muted">${fmt.length} biểu đồ: số lượt, eCPM và tỉ trọng doanh thu của từng format</span></summary>${cardGrid(fmt.map(card))}</details>` : ''
    return (all.length ? head('ads', GROUP_LABEL.ads) + cardGrid(all.map(card)) : '') + fold
  }
  const { cells, last: cl } = loadCohort(v.db, app, days[0])
  const coh = COHORT.map(d => ({ d, s: cohortSeries(d, cells, cl, days, facts) })).filter(x => x.s.values.some(y => y != null))
  const cohort = coh.length ? head('ret', 'Giữ chân và LTV theo ngày cài', 'Retention Dn: user mở app ngày thứ N ÷ user cài ngày đó (first_open); app Kotlin lệch ±1 ngày quanh nửa đêm UTC. LTV: doanh thu ads cộng dồn ÷ user cài ngày đó.')
    + cardGrid(coh.map(x => chartCard(app, x.d.label, x.d.unit, x.s, x.d.id, '', [], true))) : ''
  // what leads: users and money, then retention, then the ad detail, crashes and the app's own events
  const parts = [['user', GROUP_LABEL.user, group('user')], ['biz', GROUP_LABEL.biz, group('biz')], ['ret', 'Giữ chân', cohort], ['ads', GROUP_LABEL.ads, group('ads')],
    ['tech', GROUP_LABEL.tech, group('tech')], ['app', GROUP_LABEL.app, group('app')]] as const
  const jump = `<nav class="report-jump" aria-label="Nhảy tới nhóm biểu đồ">${parts.filter(p => p[2]).map(([g, label]) => `<a href="#${groupId(g)}">${esc(label)}</a>`).join('')}</nav>`
  const legend = '<div class="legend" aria-hidden="true"><span><i class="raw"></i>theo ngày</span><span><i class="s1"></i>MA7</span><span><i class="s2"></i>MA28</span></div>'
  const lede = `<div class="report-lede"><p>Ngày UTC, số đến hết ${esc(last)}. Vạch nhỏ dưới trục là ngày publish RC hoặc ra bản mới. <span class="report-hover">Rê chuột lên biểu đồ để xem số từng ngày.</span> Bấm vào biểu đồ để xem toàn màn hình và chọn khoảng ngày.</p>${legend}</div>`
  return `<div class="report-page">${nav}${jump}${lede}${board(parts.map(p => p[2]).join(''))}</div>`
}

export const report: Module<ReportData> = {
  id: 'report', title: 'Report', group: 'report', daily: '07:05', timeout: 45 * 60,

  init: initStore,

  async collect({ now, signal, db }) {
    if (!APPS.length) throw new NotConfigured('chưa có app trong data/config.json')
    const runs: Run[] = []
    // a source never set up here is not a failure; one that has given numbers before and is now missing is
    const had = (key: string) => !!db.prepare('select 1 from report_facts where key = ? limit 1').get(key)
    const dbFresh = !had('session_start.users'), crashFresh = !had('crash.total')
    // 4 Databuckets calls, one at a time (each ~100 s); the last 3 complete days are refreshed every run
    await step(runs, 'Số chính', signal, async () => {
      const [r] = await runEql([{ eql: eql.core(4), cols: COLS.core }], signal)
      const f = toFacts('core', r.rows, now); saveFacts(db, f); return f.length
    }, dbFresh)
    const fq = formatQueries(4)
    await step(runs, fq.length > 1 ? 'Format ads và Idol video' : 'Format ads', signal, async () => {
      const [f, m] = await runEql(fq, signal)
      const facts = [...toFacts('formats', f.rows, now), ...(m ? toFacts('idolModes', m.rows, now, ['idol']) : [])]; saveFacts(db, facts); return facts.length
    }, dbFresh)
    await step(runs, 'Event riêng app', signal, async () => {
      const [r] = await runEql([{ eql: eql.appEvents(4), cols: COLS.appEvents }], signal)
      const f = toFacts('appEvents', r.rows, now); saveFacts(db, f); return f.length
    }, dbFresh)
    await step(runs, 'Cohort', signal, async () => {
      const qs = cohortQueries(3, RDS_DAILY), res = await runEql(qs, signal)
      const c = res.flatMap((r, i) => toCohort(r.rows, now, RDS_DAILY, qs[i].apps)); saveCohort(db, c); return c.length
    }, dbFresh)
    await step(runs, 'Crashlytics theo ngày', signal, () => crashDays(db, now, 3, signal), crashFresh)
    await step(runs, 'Mốc RC', signal, () => rcEvents(db, signal))
    const failed = runs.filter(r => !r.ok)
    // " · " stays the separator of the stored text: plainError (Hôm nay's alert) and Theo dõi's list split on it. Report's own panel says it with plainError
    if (failed.length) throw new Error(failed.map(f => `${f.name}: ${f.error}`).join(' · '))
    return { runs }
  },

  // The apps' summary: one row per app, from 48rem a table. DAU is the lead figure of the row, set large with its 30-day trace
  // (the only chart of the row); the other five metrics are a figure and its arrow each. Below 48rem it restacks into one labelled
  // block per app (DAU across the block, the rest 2 a row, 3 from 40rem).
  panel(s, v) {
    const cols = [['dau', 'DAU'], ['new', 'User mới'], ['iaa', 'Doanh thu ads'], ['arpdau', 'ARPDAU'], ['d1', 'Retention D1'], ['crash_free', 'Crash-free']] as const
    const tail = <T,>(xs: T[]) => xs.slice(-30)
    const sums = APPS.map(a => appSummary(v, a.key))
    // D1 is by install day, so its day is not the row's day. One day for every app: say it once, in the column head ("cài 29/11"
    // inside each cell was 106px in a 90px cell at 768 to 840); different days: each cell says its own, on a line of its own
    const d1Days = [...new Set(sums.flatMap(sm => (h => h ? [h.day] : [])(sm && headline(sm.d1))))]
    const d1Day = d1Days.length === 1 ? d1Days[0] : null
    const rows = APPS.map((a, i) => {
      const sm = sums[i]
      const name = `<th scope="row"><a href="/report/app/${esc(a.key)}">${esc(a.name)}</a>${sm ? `<span class="report-day">đến ${esc(ddmm(sm.last))}</span>` : ''}</th>`
      if (!sm) return `<tr class="report-none">${name}<td colspan="6" class="muted">Chưa có số.</td></tr>`
      return `<tr>${name}${cols.map(([id, label]) => {
        const k = id === 'd1' ? { unit: 'pct' as const, s: sm.d1 } : (x => x && { unit: x.m.unit, s: x.s })(sm.key.find(x => x.m.id === id))
        const h = k && headline(k.s)
        const text = id === 'd1' && d1Day ? `${label}, cài ${ddmm(d1Day)}` : label // the phone layout has no column head: the label carries it
        const lead = id === 'dau'
        if (!k || !h) return `<td class="num" data-label="${esc(text)}">chưa có</td>`
        const odd = id !== 'new' && id !== 'd1' && outlier(k.s.values) // same check as alerts()
        return `<td class="num${lead ? ' report-lead' : ''}" data-label="${esc(text)}"><span class="report-v">${esc(fmtUnit(k.unit, h.v))}</span>
          <span class="report-d">${delta(h.vsMa7, id, '') || '<span class="muted">chưa có</span>'}</span>${id === 'd1' && !d1Day ? `<span class="report-day">cài ${esc(ddmm(h.day))}</span>` : ''}
          ${sparkline(tail(k.s.values), tail(k.s.ma7), `${label} ${a.name} 30 ngày; đường đậm là MA7`)}${odd ? pill('warn', 'Bất thường') : ''}</td>`
      }).join('')}</tr>`
    }).join('')
    // the run's error as the alerts say it (Vietnamese reason, pieces joined by commas), never the raw " · " of the stored text
    const err = s && !s.ok && s.at ? `<p class="report-err">${pill('warn', 'Lỗi')}<span>Lần chạy ${esc(ago(s.at, v.now))} lỗi: ${esc(plainError(s.error, 90))}. Số bên dưới là số đã lưu, đến ngày ghi ở từng app.</span></p>` : ''
    const runs = s?.data?.runs ?? []
    // a step that went well is a line of plain text with its tick; only a failed or unconfigured one is a chip (the ledger stays calm when all is well)
    const step1 = (r: Run) => r.ok && r.error ? pill('mute', `${r.name}: chưa cấu hình`) : r.ok ? `<span><span class="ok-t">✓</span> ${esc(r.name)}, <span class="measured">${Math.round(r.ms / 1000)} s</span></span>` : pill('bad', `✗ ${r.name}, ${Math.round(r.ms / 1000)} s`)
    const foot = `<div class="report-foot"><p>Đường nhỏ là 30 ngày, nét đậm là MA7. Bất thường: ngoài khoảng MA28 ± 2σ. Chạy mỗi ngày lúc 07:05.</p>${runs.length
      ? `<div class="report-runs"><span class="muted">Lần lấy số ${esc(ago(s?.dataAt, v.now))}:</span>${runs.map(step1).join('')}</div>` : ''}</div>`
    const th = ([id, l]: readonly [string, string]) => `<th scope="col" class="num">${esc(l)}${id === 'd1' && d1Day ? `<span class="report-day">cài ${esc(ddmm(d1Day))}</span>` : ''}</th>`
    return section(`Hôm qua của ${APPS.length} app`, `<div class="report-body"><div class="report-main">${err}<table class="report-sum"><thead><tr><th scope="col">App</th>${cols.map(th).join('')}</tr></thead><tbody>${rows}</tbody></table></div>${foot}</div>`,
      'Ngày UTC. Mũi tên là thay đổi tương đối so với MA7 của 7 ngày trước đó, kể cả ở cột %: từ 15% xuống 12% là ▼20%.', 'report', { span: 'all', cls: 'report-panel' })
  },

  // Hôm nay: one tile per app, the figure the owner opens the hub for (DAU) with 30 days of shape behind it
  today(_s, v) {
    const tiles = APPS.map(a => {
      const sm = appSummary(v, a.key)
      if (!sm) return ''
      const get = (id: string) => { const k = sm.key.find(x => x.m.id === id); return k ? { ...k, h: headline(k.s) } : null }
      const dau = get('dau'), tail = <T,>(xs: T[]) => xs.slice(-30)
      const fig = dau?.h ? `<div class="tile-fig"><span class="fig">${esc(fmtUnit(dau.m.unit, dau.h.v))}</span><span class="unit">DAU</span>${delta(dau.h.vsMa7, 'dau', '')}</div>` : ''
      const spark = dau ? sparkline(tail(dau.s.values), tail(dau.s.ma7), `DAU ${a.name} 30 ngày; đường đậm là MA7`) : ''
      const kv = ['iaa', 'arpdau'].map(id => {
        const k = get(id)
        return k?.h ? `<div><dt>${esc(k.m.label)}</dt><dd>${esc(fmtUnit(k.m.unit, k.h.v))} ${delta(k.h.vsMa7, id, '')}</dd></div>` : ''
      }).join('')
      return `<a class="tile" href="/report/app/${esc(a.key)}"><div class="tile-name">${esc(a.name)}<span>${esc(sm.last.slice(8, 10))}/${esc(sm.last.slice(5, 7))}</span></div>${fig}${spark}${kv ? `<dl class="kv">${kv}</dl>` : ''}</a>`
    }).filter(Boolean).join('')
    return tiles ? `<div class="board-head"><h2>Hôm qua của ${APPS.length} app</h2><p>Ngày UTC; mũi tên so với MA7 của 7 ngày trước đó.</p></div><div class="tiles seam report-tiles">${tiles}</div>` : ''
  },

  alerts(_s, v) {
    const out: Alert[] = []
    for (const a of APPS) {
      const sm = appSummary(v, a.key)
      if (!sm) continue
      for (const { m, s } of sm.key) {
        if (m.id === 'new') continue
        const h = headline(s)
        // deep link to the chart card the alert is about (chartCard's section id), not the top of a 46-chart page
        const href = `/report/app/${encodeURIComponent(a.key)}#report-${m.id}`
        if (m.id === 'iaa' && h?.vsMa7 != null && h.vsMa7 < -0.3) { out.push({ tone: 'bad', text: `${a.name}: ${m.label} ${ddmm(h.day)} thấp hơn ${num(-h.vsMa7 * 100)}% so với MA7 hôm trước`, href }); continue }
        const o = outlier(s.values)
        if (o) out.push({ tone: 'warn', text: `${a.name}: ${m.label} ${ddmm(s.days.at(-1)!)} là ${fmtUnit(m.unit, s.values.at(-1))}, ngoài khoảng MA28 ± 2σ (${o.z > 0 ? 'cao' : 'thấp'} bất thường)`, href })
      }
    }
    return out
  },

  routes: [{
    method: 'GET', path: '/report/app/:key/chart/:id',
    handle: (req, v) => {
      const body = zoomPage(v, req.params.key, req.params.id, req.query.get('d'))
      const a = APPS.find(x => x.key === req.params.key)
      // noRefresh on the three read-only pages: the numbers change once a day, and a reload shut an open table and moved the page (audit DASH-06)
      return body ? { title: `${[...metricsFor(req.params.key), ...COHORT].find(x => x.id === req.params.id)!.label} · ${a!.name}`, body, bare: true, noRefresh: true }
        : { title: 'Không có biểu đồ này', body: board(section('Report', empty('Không có biểu đồ này, hoặc app chưa có số.'), '', '', { span: 'all' })), status: 404, noRefresh: true }
    },
  }, {
    method: 'GET', path: '/report/app/:key',
    handle: (req, v) => APPS.some(a => a.key === req.params.key)
      ? { title: `Report · ${APPS.find(a => a.key === req.params.key)!.name}`, body: detailPage(v, req.params.key), noRefresh: true }
      : { title: 'Không có app này', body: board(section('Report', empty('Không có app này.'), '', '', { span: 'all' })), status: 404, noRefresh: true },
  }],

  css: String.raw`
/* summary (group page): one row per app. DAU leads (large, with its trace), the other five are a figure and an arrow. A table from 48rem, one
   labelled block per app below. From 120rem the table keeps a reading width and the notes and the run ledger sit beside it. */
.report-body { display: grid; gap: var(--space-md); min-width: 0 }
.report-main { display: grid; gap: var(--space-sm); min-width: 0 }
.report-err { display: flex; align-items: baseline; gap: var(--space-xs); font-size: var(--text-sm) }
.report-err > span:last-child { min-width: 0; overflow-wrap: anywhere }
.report-sum { table-layout: fixed }
.report-sum th, .report-sum td { white-space: normal }
.report-sum thead th:first-child { width: 7rem }
.report-sum thead th:nth-child(2) { width: 22% }
.report-sum thead th { vertical-align: bottom }
.report-sum tbody th, .report-sum tbody td { padding-top: var(--space-md); padding-bottom: var(--space-md); vertical-align: baseline } /* baselines, so the large DAU and the small figures sit on one line */
.report-sum tbody th { font-weight: 500 }
.report-day { display: block; font-size: var(--text-xs); font-weight: 400; color: var(--muted) }
.report-v { display: block; font-size: var(--text-md); font-weight: 500; line-height: 1.25; font-variant-numeric: tabular-nums; white-space: nowrap }
.report-lead .report-v { color: var(--cool); font-size: var(--text-2xl); line-height: 1.1 }
.report-d { display: block; font-size: var(--text-xs); white-space: nowrap }
.report-d .delta { font-size: var(--text-xs) }
.report-sum .pill { margin-top: var(--space-xs) }
.report-sum svg.spark { height: 32px; max-width: 9rem; margin: var(--space-xs) 0 0 auto }
.report-sum svg.spark .area { display: none } /* one line (MA7) over the faint daily trace: no fill under it */
.report-foot { display: grid; gap: var(--space-xs); align-content: start; padding-top: var(--space-sm); border-top: 1px solid var(--rule); font-size: var(--text-xs); color: var(--muted) }
.report-runs { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2xs) var(--space-md) }
.report-runs .pill { white-space: normal; line-height: 1.3 }
@media (max-width: 47.99rem) {
  .report-sum, .report-sum tbody { display: block }
  .report-sum thead { display: none }
  .report-sum tr { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-md) var(--space-lg); padding: var(--space-md) 0; border-top: 1px solid var(--rule) }
  .report-sum tbody tr:first-child { border-top: 0; padding-top: 0 }
  .report-sum tbody tr > * { display: block; padding: 0; border: 0; text-align: left; background: none }
  .report-sum tbody th { grid-column: 1 / -1; display: flex; justify-content: space-between; align-items: baseline; gap: var(--space-sm); font-size: var(--text-lg) }
  .report-sum td::before { content: attr(data-label); display: block; font-size: var(--text-xs); color: var(--muted) }
  .report-sum .report-none td { grid-column: 1 / -1 }
  /* DAU across the block: its figure and arrow on the left, the trace to their right */
  .report-sum tbody tr > td.report-lead { grid-column: 1 / -1; display: grid; grid-template-columns: auto minmax(0, 1fr); grid-template-areas: "label label" "v s" "d s"; column-gap: var(--space-lg); align-items: end }
  .report-lead::before { grid-area: label }
  .report-lead .report-v { grid-area: v } .report-lead .report-d { grid-area: d }
  .report-sum .report-lead svg.spark { grid-area: s; align-self: center; width: 100%; max-width: none; margin: 0; height: 40px }
  .report-lead .pill { grid-column: 1; justify-self: start }
}
@media (min-width: 40rem) and (max-width: 47.99rem) { .report-sum tr { grid-template-columns: repeat(3, minmax(0, 1fr)) } }
@media (min-width: 48rem) and (max-width: 79.99rem) {
  .report-sum th, .report-sum td { padding-left: var(--space-2xs); padding-right: var(--space-2xs) }
  .report-sum tr > :first-child { padding-left: 0 } .report-sum tr > :last-child { padding-right: 0 }
  .report-sum thead th:first-child { width: 6rem }
}
/* "0,0522 US$" at 15px is 84px in a 96px cell at 768: the figures stay at 15px on the narrowest tablets, the DAU at 22px */
@media (min-width: 48rem) and (max-width: 50.99rem) { .report-lead .report-v { font-size: var(--text-xl) } }
@media (min-width: 80rem) {
  .report-sum thead th:first-child { width: 10rem } .report-v { font-size: var(--text-lg) } .report-lead .report-v { font-size: var(--text-fig) } .report-sum svg.spark { height: 36px }
}
@media (min-width: 120rem) {
  .report-body { grid-template-columns: minmax(0, 96rem) minmax(18rem, 1fr); gap: var(--space-xl); align-items: start }
  .report-foot { padding-top: 0; border-top: 0 }
  .report-runs { display: grid; justify-items: start }
}

/* hôm nay: the four apps are one surface divided by seams, not four boxes */
.report-tiles { gap: 1px }
.report-tiles > .tile { border: 0; border-radius: 0 }
@media (hover: hover) { .report-tiles > a.tile:hover { background: var(--paper-3) } }
.report-tiles > .tile:focus-visible { outline-offset: -2px } /* the seam clips what is drawn outside it */

/* detail page: app tabs, the way to a group, the reading line, then each group as one surface of charts */
.report-page { display: grid; gap: var(--space-md); min-width: 0 }
.report-page > .board { grid-auto-flow: row; margin-top: var(--space-xs); align-items: stretch }
@media (hover: none) { .report-hover { display: none } }
.report-page .board-head:not(:first-child) { margin-top: var(--space-md) }
.report-apps { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: var(--space-3xs); padding: var(--space-3xs); background: var(--paper-2); border: 1px solid var(--rule); border-radius: var(--radius-pill) }
.report-apps a { display: flex; align-items: center; justify-content: center; min-height: 40px; padding: 0 var(--space-xs); border-radius: var(--radius-xs); color: var(--muted);
  font-size: var(--text-sm); font-weight: 500; text-decoration: none; white-space: nowrap; transition: background-color var(--dur-micro) var(--ease-out), color var(--dur-micro) var(--ease-out) }
.report-apps a[aria-current="page"] { background: var(--accent-soft); color: var(--ink); font-weight: 600 }
@media (hover: hover) { .report-apps a:not([aria-current]):hover { background: var(--paper-3); color: var(--ink) } }
@media (min-width: 40rem) { .report-apps { justify-self: start; grid-auto-columns: auto } .report-apps a { padding: 0 var(--space-lg) } }
/* the way to a group: the page is 46 charts long. Plain links on a hairline (a scrolling row to the screen edge on a phone: the link cut at the edge says there are more), wrapped from 40rem */
.report-jump { display: flex; gap: var(--space-lg); overflow-x: auto; scrollbar-width: none; margin-inline: calc(-1 * var(--gutter)); padding: 0 var(--gutter); border-bottom: 1px solid var(--rule) }
.report-jump::-webkit-scrollbar { display: none }
.report-jump a { flex: none; display: inline-flex; align-items: center; min-height: 40px; color: var(--ink-2); font-size: var(--text-sm); font-weight: 500; text-decoration: none; white-space: nowrap }
@media (hover: hover) { .report-jump a:hover { color: var(--ink); text-decoration: underline; text-decoration-color: var(--accent) } }
.report-jump a:focus-visible { outline-offset: -2px } /* the row scrolls, so it clips an outline drawn outside the link */
@media (min-width: 40rem) { .report-jump { flex-wrap: wrap; overflow: visible; margin-inline: 0; padding: 0; column-gap: var(--space-xl) } }
@media (pointer: coarse) { .report-jump a, .report-apps a, .report-zoom-back, .report-sum tbody th a { min-height: 44px } .report-sum tbody th a { display: inline-flex; align-items: center } }
.report-lede { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-xs) var(--space-lg); font-size: var(--text-sm); color: var(--muted) }
.report-lede p { flex: 1 1 28rem; max-width: 75ch }
/* a group's charts are one surface (.seam): a cell each on a 12-column track, a hairline between cells. The cell's --s2/--s3/--s4 spans come from
   spans() in TS (balanced, no hole in the last row, so the seam's ground never shows) */
.report-cards { grid-column: 1 / -1 }
.report-cell { display: grid; min-width: 0; container-type: inline-size } /* the card fills its cell, so the cards of a row are as tall as the tallest */
.report-cell:has(> .report-chart:target) { box-shadow: inset 2px 0 0 var(--accent) } /* where an alert or a chip landed */
@media (min-width: 48rem) { .report-cards { grid-template-columns: repeat(12, minmax(0, 1fr)) } .report-cell { grid-column: span var(--s2) } }
@media (min-width: 80rem) { .report-cell { grid-column: span var(--s3) } }
@media (min-width: 120rem) { .report-cell { grid-column: span var(--s4) } }
/* the 15 per-format charts, folded: the summary reads as the group's heading row */
.report-fold { grid-column: 1 / -1; margin-top: var(--space-md) }
.report-fold > summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2xs) var(--space-sm); color: var(--ink) }
.report-fold > summary::before { align-self: center }
.report-fold > summary span { font-size: var(--text-sm); font-weight: 400 }
.report-fold[open] > .report-cards { margin-top: var(--space-xs) }
/* a chart card is a hairline-divided cell, not a panel: the cell's padding is the card's padding */
.report-cell > .report-chart { background: none; border: 0; border-radius: 0; padding: 0; gap: var(--space-xs); align-content: start }
.report-chart .panel-head h2 { font-size: var(--text-md) }
.report-read { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--space-2xs) var(--space-md); min-height: 4.5rem; align-content: start } /* a reserved height: the plots of a row start on one line whether the two arrows fit beside the figure or wrap under it */
.report-chart .panel-head .act a { color: var(--muted); text-decoration: none } /* twenty-two underlined "Phóng to" were noise; the chart itself opens the zoom too */
@media (hover: hover) { .report-chart .panel-head .act a:hover { color: var(--ink); text-decoration: underline } }
.report-fig { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2xs) var(--space-sm); font-size: var(--text-lg) }
.report-fig > .muted { font-size: var(--text-sm) }
.report-fig .fig { font-size: var(--text-2xl) }
.report-deltas { display: grid; gap: var(--space-3xs); min-width: 0; font-size: var(--text-xs) }
.report-deltas .delta { font-size: var(--text-xs) }
.report-chart svg.chart { margin-top: var(--space-xs); max-width: 64rem }
.report-chart .legend, .report-chart svg.chart text.val { display: none }
.report-note { font-size: var(--text-xs); color: var(--muted) }
/* the chart is a 600-unit viewBox drawn at the width of its cell: the labels grow as it shrinks and shrink as it widens, so they stay about 10 to 13px
   (the chart stops at 64rem, so the last step holds for every wider cell) */
@container (max-width: 34.99rem) { .report-chart svg.chart text { font-size: 13px } }
@container (max-width: 28.74rem) { .report-chart svg.chart text { font-size: 16px } }
@container (max-width: 23.74rem) { .report-chart svg.chart text { font-size: 19px } }
@container (max-width: 19.99rem) { .report-chart svg.chart text { font-size: 21px } }
@container (min-width: 45rem) { .report-chart svg.chart text { font-size: 9px } }
@container (min-width: 50rem) { .report-chart svg.chart text { font-size: 8px } }
@container (min-width: 57rem) { .report-chart svg.chart text { font-size: 7px } }
@container (min-width: 64rem) { .report-chart svg.chart text { font-size: 6.5px } }

/* forced colours: fills and shadows are replaced, so what a seam, the current tab or the arrived-at card told by them needs a line */
@media (forced-colors: active) {
  .report-cell, .report-tiles > .tile { outline: 1px solid CanvasText; outline-offset: -1px }
  .report-cell:has(> .report-chart:target) { box-shadow: none; border-left: 2px solid Highlight }
  .report-apps a[aria-current="page"] { border-bottom: 2px solid Highlight }
}

/* zoom: one chart on a bare page, the first screen is the chart */
.report-zoom-link { display: block; color: inherit; text-decoration: none; cursor: zoom-in }
.report-zoom { display: grid; gap: var(--space-lg); min-width: 0 }
.report-zoom-screen { display: flex; flex-direction: column; gap: var(--space-xs); min-height: 20rem;
  height: calc(100dvh - max(var(--space-sm), env(safe-area-inset-top)) - var(--space-xs)) }
.report-zoom-head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-xs) var(--space-sm) }
.report-zoom-head h1 { font-size: var(--text-xl) }
.report-zoom-back { gap: var(--space-xs); padding-left: var(--space-sm) }
.report-zoom-back::before { content: ""; width: 6px; height: 6px; border-left: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(45deg); margin-left: var(--space-2xs) } /* a chevron drawn in CSS, not an arrow typed before the name */
.report-range { flex: 1 1 100% }
@media (min-width: 40rem) { .report-range { flex: 0 0 auto; margin-left: auto } }
.report-zoom-fig { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2xs) var(--space-md) }
.report-zoom-fig .fig { font-size: var(--text-2xl) }
.report-zoom-fig .report-deltas { display: flex; flex-wrap: wrap; gap: var(--space-2xs) var(--space-md); font-size: var(--text-sm) }
.report-zoom-fig .report-deltas .delta { font-size: var(--text-sm) }
.report-zoom-key { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3xs) var(--space-md); font-size: var(--text-xs); color: var(--muted) }
.report-zoom-chart { flex: 1 1 auto; min-height: 12rem }
.report-zoom-more { display: grid; gap: var(--space-sm); max-width: 60rem }
.report-zoom-more h2 { font-size: var(--text-md); margin-top: var(--space-xs) }
.report-zoom-more .list > li { display: grid; grid-template-columns: 4rem minmax(0, 1fr); gap: var(--space-xs); padding-block: var(--space-xs) } /* the marks are a ledger: the day, then what happened */
.report-zoom-more .list > li:first-child { padding-top: 0 }
`,
}
