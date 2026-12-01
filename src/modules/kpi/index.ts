// Company KPI scorecard for this hub's apps (plan §17, D31): the company page's metrics and scores, computed here.
// Once a day: 1 Databuckets call (the scorecard's 5 EQL, queries.ts). Rating, crash and ANR rates are Play Console's, read
// by the `consoles` module (soft dependency, read at render; owner 20/11: crash and ANR from the console, not Crashlytics).
// Scores are computed at render (score.ts), so a fresh console reading counts without a new call. Read-only: nothing goes back to the company page (the owner may only view
// it, and R4).
import type { DatabaseSync } from 'node:sqlite'
import { ADMOB_NATIVE_REPORT, APPS, type App } from '../../config.ts'
import { ago, board, boardHead, brief, cut, empty, esc, num, pill, section, stale, usd } from '../../core/html.ts'
import { NotConfigured, type Module, type View } from '../../core/types.ts'
import { runEql } from '../../lib/databuckets.ts'
import type { ConsolesData } from '../consoles.ts'
import { addDays, utcDay } from '../../lib/days.ts'
import { queries, toRaw, windows, type Part, type Raw, type Windows } from './queries.ts'
import { METRICS, SCALES, SCALES_AS_OF, score, thin, toneRatio, toneTotal, totals, TYPES, values, type Group, type Key, type Values, type Vitals } from './score.ts'

// (runs before 20/11 also carry Crashlytics fields: crash, crashError, crashDay; nothing reads them now)
export type AppData = { key: string; raw: Raw }
// errors: the queries whose result was refused this run (the agent changed them): their metrics have no number
export type KpiData = { today: string; windows: Windows; apps: AppData[]; errors?: { part: Part; error: string }[] }
const PART_LABEL: Record<Part, string> = { activity: 'hoạt động 7 ngày', feature: 'Use Feature', retention: 'Retention D1', paid: 'Paid User D7', revenue: 'doanh thu 30 ngày' }

const scored = () => APPS.filter(a => a.kpiType)

export function init(db: DatabaseSync) {
  // one row per run day (UTC) × app × metric, the console's (rating, crash, ANR) excluded: history for a later chart.
  // Old `cl.*` rows are Crashlytics counts of runs before 20/11, read by nothing now
  db.exec('create table if not exists kpi_values (day text not null, app text not null, key text not null, value real not null, primary key (day, app, key)) without rowid')
}

/** One run's Databuckets metrics. */
export function saveRun(db: DatabaseSync, today: string, apps: AppData[]) {
  const ins = db.prepare('insert or replace into kpi_values (day, app, key, value) values (?, ?, ?, ?)')
  for (const d of apps) for (const [k, x] of Object.entries(values(d.raw, null, null) as Values)) if (x != null) ins.run(today, d.key, k, x)
}

/** dd/mm of a UTC day; a window's last day is the day before its exclusive `to`. */
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`
const span = (w: { from: string; to: string }) => `${ddmm(w.from)}–${ddmm(addDays(w.to, -1))}`

// the company page scores Play Console's "Default Google Play rating" (owner 19/11), not the public US one of `listing`
const ratingOf = (v: View, key: string) => v.slot<ConsolesData>('consoles')?.data?.vitals.find(x => x.key === key)?.rating ?? null
// Play Console's user-perceived crash and ANR rates (in %, 28 days, as `consoles` reads them) as fractions (owner 20/11)
const vitalOf = (v: View, key: string) => v.slot<ConsolesData>('consoles')?.data?.vitals.find(x => x.key === key)
const vitalsOf = (v: View, key: string): Vitals => {
  const x = vitalOf(v, key), f = (p: number | null | undefined) => p == null ? null : p / 100
  return { crash: f(x?.crash), anr: f(x?.anr) }
}
// Native CTR from the AdMob report `consoles` reads (plan §17g); null when it has none: Databuckets' number then
const admobCtrOf = (v: View, key: string) => v.slot<ConsolesData>('consoles')?.data?.native?.ctr[key] ?? null

/** The refused query a metric of this app comes from (an app with no Home event divides by activity's new users). */
const refusedFor = (a: App, m: (typeof METRICS)[number], errors: KpiData['errors']) =>
  (errors ?? []).find(e => e.part === m.src || (m.src === 'feature' && !a.kpiHomeEvent && e.part === 'activity'))

/** Scores at render. A metric whose query was refused this run takes the last number stored for it, with that day (as
 *  Crashlytics does): the number exists, the hub could not fetch it, and 0 points made the total wrong (20/11: the agent
 *  changed Retention and Paid D7, Hybrid apps lost up to 28 points). Never stored before: no number, 0 points. */
export function scoreApp(v: View, a: App, d: AppData | undefined, errors?: KpiData['errors']) {
  if (!d) return null
  const vals = values(d.raw, vitalsOf(v, a.key), ratingOf(v, a.key), admobCtrOf(v, a.key)), old: Partial<Record<Key, string>> = {}
  for (const m of METRICS) if (vals[m.key] == null && refusedFor(a, m, errors)) {
    const r = v.db.prepare('select day, value from kpi_values where app = ? and key = ? order by day desc limit 1').get(a.key, m.key) as { day: string; value: number } | undefined
    if (r) { vals[m.key] = r.value; old[m.key] = r.day }
  }
  const off = thin(d.raw) // too few people to judge: out of every scale (page 25/11, plan §17i)
  return { vals, off, t: totals(vals, off), old }
}
type Scored = NonNullable<ReturnType<typeof scoreApp>>

const fmt = (unit: 'pct' | 'x' | 'star', x: number | null) => {
  if (x == null) return null
  if (unit === 'star') return `${num(x, 2)}★`
  if (unit === 'x') return num(x, 2)
  const p = x * 100
  // the company page's format: 0,04% / 0,421% below 1%, 2 decimals below 10%, 1 above
  return p < 1 ? `${p.toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 3 })}%` : `${num(p, p < 10 ? 2 : 1)}%`
}
const target = (unit: 'pct' | 'x' | 'star', s: NonNullable<ReturnType<typeof score>>['spec']) => {
  const t = (x: number) => unit === 'pct' ? `${num(x * 100, x * 100 < 1 ? 2 : 0)}%` : unit === 'star' ? `${num(x, 1)}★` : num(x, 0)
  return s.dir === 'range' ? `${t(s.target[0])}–${t(s.target[1])}` : `${s.dir === 'lower' ? '<' : '>'} ${t(s.target)}`
}
const TONE_WORD = { ok: 'Đạt chuẩn', warn: 'Gần đạt', bad: 'Chưa đạt' } as const
const RULE = 'Mỗi chỉ số có trần như cột Max của sheet: 100% cho 4 chỉ số chất lượng, tỷ lệ thấy paywall, ads toàn màn hình, '
  + 'Subscription share và IMPDAU thang IAP; 130% cho các chỉ số kiếm tiền còn lại, nên tổng cao nhất khoảng 114–117. '
  + 'Chỉ số có mẫu số dưới 1.000 user (dưới 100 giao dịch với Subscription share) không chấm, điểm của nó chia cho các chỉ số còn lại. '
  + 'Chỉ số chưa có số được 0 điểm.'
const bar = (total: number, label: string) =>
  `<progress class="kpi-bar kpi-${toneTotal(total)}" value="${Math.max(0, Math.min(100, total)).toFixed(1)}" max="100" aria-label="${esc(label)}"></progress>`
const metricName = (k: Key) => METRICS.find(m => m.key === k)!.name
const STATS = [['ok', 'Đạt chuẩn', 'Từ 100 điểm ở thang chính'], ['warn', 'Gần đạt', 'Từ 70 đến dưới 100'], ['bad', 'Chưa đạt', 'Dưới 70'],
  ['miss', 'Còn thiếu số', 'Điểm đang thấp hơn thực tế']] as const

function panel(s: { ok: boolean; data?: KpiData; dataAt?: number; error?: string; unset?: string } | undefined, v: View) {
  const apps = scored()
  const o = { span: 'all' as const, cls: 'kpi-panel' } // the 7-column table uses the whole row (a span 2 left a third to a half of it empty, audit DASH-14)
  if (!s?.data) return section('Điểm KPI', `${stale(s, v.now)}${s?.unset ? '' : empty('Chưa có số. Lấy mỗi ngày lúc 07:10.')}`, '', 'kpi', o)
  const errs = s.data.errors ?? [], days = new Set<string>()
  const tally = { ok: 0, warn: 0, bad: 0, miss: 0 }
  const rows = apps.map(a => {
    const d = s.data!.apps.find(x => x.key === a.key), sc = scoreApp(v, a, d, errs)
    for (const d of Object.values(sc?.old ?? {})) days.add(ddmm(d!))
    // the main scale's chip sits with the name; the score is the second cell, so a phone (table.restack) shows it on the name's row
    // and the rest as labelled pairs below (the 8-column table cut the score at the screen edge with no sign to scroll, audit DASH-05)
    const name = (t = '') => `<th scope="row"><a href="/report/kpi/${esc(a.key)}">${esc(a.name)}</a>${t}</th>`
    if (!sc) return `<tr>${name()}<td class="muted wrap" colspan="6">Chưa có số, chờ lần lấy kế tiếp.</td></tr>`
    const main = sc.t[a.kpiType!], tone = toneTotal(main.total), nu = d?.raw.activity?.new_users
    tally[tone]++
    if (main.missing.length) tally.miss++
    return `<tr>${name(` ${pill('info', a.kpiType!)}`)}
      <td class="num"><span class="kpi-score"><span class="kpi-fig ${tone}-t">${num(main.total, 1)}</span>${bar(main.total, `${a.kpiType} ${num(main.total, 1)} trên 100`)}</span><span class="sub ${tone}-t">${TONE_WORD[tone]}</span></td>
      <td class="num" data-label="User mới">${nu == null ? '—' : num(nu)}</td>
      ${TYPES.map(tpl => `<td class="num${tpl === a.kpiType ? '' : ' muted'}" data-label="${tpl}">${num(sc.t[tpl].total, 1)}</td>`).join('')}
      <td class="num" data-label="Thiếu số">${main.missing.length ? `<span class="warn-t" title="${esc(main.missing.map(metricName).join(', '))}">${main.missing.length}</span>` : '<span class="ok-t">Đủ</span>'}</td></tr>`
  }).join('')
  // the company page's four counts over the table (owner 25/11: "trực quan như artifact")
  const stats = `<div class="kpi-stats">${STATS.map(([k, label, hint]) => `<div class="kpi-stat kpi-${k}"><span class="kpi-stat-top"><span class="kpi-dot" aria-hidden="true"></span>${label}</span><span class="big${k === 'miss' ? '' : ` ${k}-t`}">${tally[k]}</span><span class="sub muted">${hint}</span></div>`).join('')}</div>`
  const w = s.data.windows
  const dbNote = errs.length ? `<p class="sub warn-t">Databuckets: ${esc(errs.map(e => PART_LABEL[e.part]).join(', '))} không lấy được lần này, ${days.size ? `dùng số lấy ngày ${esc([...days].join(', '))}` : 'các chỉ số đó 0 điểm'}: ${esc(cut(brief(errs[0].error), 140))}</p>` : ''
  return section('Điểm KPI', `${stale(s, v.now)}${dbNote}${stats}<div class="scroll"><table class="kpi-sum restack"><thead><tr><th scope="col">App, thang chính</th><th scope="col" class="num">Điểm</th><th scope="col" class="num">User mới</th>${TYPES.map(t => `<th scope="col" class="num">${t}</th>`).join('')}<th scope="col" class="num">Thiếu số</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="sub muted">Theo bộ chỉ số công ty, 100 là vừa đạt mọi chuẩn. Thang phụ in nhạt, chỉ để tham khảo. Số 7 ngày ${esc(span(w.activity))}, lấy ${esc(ago(s.dataAt, v.now))}.</p>`,
  'Ngày UTC', 'kpi', o)
}

const GROUPS: [Group, string, string][] = [['quality', 'Chất lượng app', 'Đạt chuẩn là đủ điểm, không cộng thêm'], ['ads', 'Quảng cáo', ''],
  ['retention', 'Giữ chân user', ''], ['iap', 'Bán gói trong app', '']]

/** Where a metric's number comes from, or why it has none or is not scored: the line under each metric on the page,
 *  `note` in the JSON. */
function note(v: View, a: App, sc: Scored, data: KpiData, m: (typeof METRICS)[number]) {
  const t = sc.off.get(m.key), s = source(v, a, sc, data, m)
  return t ? `Chưa đủ mẫu: ${num(t.n)} ${t.unit}, cần từ ${num(t.min)}; không chấm, điểm chia cho các chỉ số còn lại. ${s}` : s
}

function source(v: View, a: App, sc: Scored, data: KpiData, m: (typeof METRICS)[number]) {
  const w = data.windows, rating = ratingOf(v, a.key)
  if (m.key === 'native_ctr' && admobCtrOf(v, a.key) != null) return 'AdMob, báo cáo đã lưu: 7 ngày gần nhất theo giờ của AdMob, đọc mỗi sáng lúc 07:05'
  const native = v.slot<ConsolesData>('consoles')?.data?.native
  const why = m.key === 'native_ctr' && ADMOB_NATIVE_REPORT ? `Chưa có số AdMob (${native?.error ? cut(native.error, 80) : 'báo cáo chưa có app này'}), dùng Databuckets. ` : ''
  if (why && !refusedFor(a, m, data.errors)) return `${why}7 ngày ${span(w.activity)}`
  const err = refusedFor(a, m, data.errors)
  if (err) return `${sc.old[m.key] ? `Dùng số lấy ngày ${ddmm(sc.old[m.key]!)}; ` : ''}Databuckets lần này: ${cut(brief(err.error), 90)}`
  switch (m.src) {
    case 'vitals': {
      const x = vitalOf(v, a.key)
      return x?.[m.key as 'crash' | 'anr'] != null ? `Play Console, tỷ lệ ${m.key === 'crash' ? 'sự cố' : 'ANR'} mà người dùng nhận thấy, 28 ngày; đọc mỗi sáng lúc 07:05`
        : !v.slot('consoles')?.data ? 'Chưa có: cần module Play Console và AdMob (consoles) đọc được Play Console'
        : `Chưa có: lần đọc Play Console gần nhất chưa ra số của app này${x?.error ? ` (${cut(x.error, 80)})` : ''}`
    }
    case 'rating': return rating != null ? 'Rating mặc định trên Google Play, đọc trong Play Console mỗi sáng'
      : v.slot('consoles')?.data ? 'Chưa có: lần đọc Play Console gần nhất chưa ra rating của app này (xem panel Play Console và AdMob)'
      : 'Chưa có: cần module Play Console và AdMob (consoles) đọc được Play Console'
    case 'feature': return !a.kpiFeatureEvent ? 'Chưa khai báo kpiFeatureEvent trong data/config.json'
      : `Có một trong ${[a.kpiFeatureEvent].flat().join(', ')}, trên ${a.kpiHomeEvent ? `user mới vào Home (${a.kpiHomeEvent})` : 'mọi user mới (app chưa khai báo kpiHomeEvent)'}, 7 ngày ${span(w.activity)}`
    case 'manual': return 'Trang công ty nhập tay; hub không lấy'
    case 'retention': return `User cài ${span(w.retention)}`
    case 'paid': return `User cài ${span(w.paid)}`
    case 'revenue': return `30 ngày ${span(w.revenue)}`
    default: return `7 ngày ${span(w.activity)}`
  }
}

function detailPage(v: View, a: App) {
  const s = v.slot<KpiData>('kpi')
  const nav = `<nav class="kpi-apps" aria-label="App">${scored().map(x => `<a href="/report/kpi/${esc(x.key)}"${x.key === a.key ? ' aria-current="page"' : ''}>${esc(x.name)}</a>`).join('')}</nav>`
  const d = s?.data?.apps.find(x => x.key === a.key)
  const sc = scoreApp(v, a, d, s?.data?.errors)
  if (!s?.data || !d || !sc) return `<div class="kpi-page">${nav}${board(section(a.name, `${stale(s, v.now)}${empty('Chưa có số. Điểm KPI lấy mỗi ngày lúc 07:10.')}`, '', '', { span: 'all' }))}</div>`
  const w = s.data.windows, rating = ratingOf(v, a.key)
  const order = [a.kpiType!, ...TYPES.filter(t => t !== a.kpiType)]
  const tiles = order.map(tpl => {
    const r = sc.t[tpl], tone = toneTotal(r.total)
    const worst = r.lost[0]
    return `<div class="tile kpi-tile${tpl === a.kpiType ? ' kpi-main' : ''}">
      <div class="tile-name">Thang ${esc(tpl)}${tpl === a.kpiType ? pill('info', 'Chính') : ''}</div>
      <div class="tile-fig"><span class="fig ${tone}-t">${num(r.total, 1)}</span><span class="unit">/ 100, ${TONE_WORD[tone].toLowerCase()}</span></div>
      ${bar(r.total, `Thang ${tpl}: ${num(r.total, 1)} trên 100`)}
      <p class="sub">${worst ? `Mất nhiều nhất: <b>${esc(metricName(worst[0]))}</b> −${num(worst[1], 1)} điểm` : 'Không mất điểm'}</p>
      ${r.missing.length ? `<p class="sub warn-t">Thiếu ${r.missing.length} chỉ số: ${esc(r.missing.map(metricName).join(', '))}</p>` : ''}
      ${r.off.length ? `<p class="sub muted">Chưa đủ mẫu, không chấm: ${esc(r.off.map(metricName).join(', '))}</p>` : ''}</div>`
  }).join('')
  // one block per metric, not a table: name and value on top, a chip per scale under them (main first), so a phone sees
  // every score without scrolling sideways; from 60rem the chips sit on the same row. Chips as the company page draws them
  // (owner 25/11): tinted by how far the metric gets, a bar to the target, "Vượt trần" past the cap
  const chip = (tpl: (typeof TYPES)[number], m: (typeof METRICS)[number], x: number | null) => {
    const r = score(tpl, m.key, x, sc.off), main = tpl === a.kpiType
    const li = (tone: string) => `<li class="kpi-chip kpi-${tone}${main && r ? ' kpi-primary' : ''}">` // no outline on a scale that skips the metric
    const name = `<span class="kpi-chip-name">${esc(tpl)}${main ? ', chính' : ''}</span>`
    if (!r) return `${li('na')}<div class="kpi-chip-head">${name}</div><span>Không tính</span></li>`
    const head = `<div class="kpi-chip-head">${name}<span class="muted">cần ${esc(target(m.unit, r.spec))}</span></div>`
    if (r.off) return `${li('na')}${head}<span>Chưa đủ mẫu, không chấm</span></li>`
    const tone = toneRatio(r.ratio), got = r.ratio == null ? 'Chưa có số' : `Đạt ${num(r.ratio * 100, 0)}%`
    // past the cap: the real attainment beside the one that counts; not for quality metrics, where meeting the target is
    // all there is (the company page does the same)
    const over = m.group !== 'quality' && r.raw != null && r.raw > r.spec.cap + 1e-9
    return `${li(tone)}${head}<progress class="kpi-bar kpi-${tone}" value="${Math.min(1, r.ratio ?? 0).toFixed(3)}" max="1" aria-label="${esc(`${tpl}: ${got.toLowerCase()} chuẩn`)}"></progress>
      <div class="kpi-chip-foot"><b>${got}</b><span>${num(r.points, 1)} / ${num(r.max, 1)} điểm</span></div>
      ${over ? `<p class="kpi-over">${pill('ok', 'Vượt trần')}<span>thật ${num(r.raw! * 100, 0)}%, tính ${num(r.spec.cap * 100, 0)}%</span></p>` : ''}</li>`
  }
  const groups = GROUPS.map(([g, label, gnote]) => {
    const items = METRICS.filter(m => m.group === g && TYPES.some(t => SCALES[t][m.key])).map(m => {
      const x = sc.vals[m.key], shown = fmt(m.unit, x)
      return `<li class="kpi-metric"><div class="kpi-m-name"><h3>${esc(m.name)}</h3><span class="sub muted">${esc(m.desc)}</span><span class="sub muted">${esc(note(v, a, sc, s.data!, m))}</span></div>
        <div class="kpi-val">${shown == null ? '<span class="muted">Chưa có số</span>' : esc(shown)}</div><ul class="kpi-chips" aria-label="Điểm theo thang">${order.map(tpl => chip(tpl, m, x)).join('')}</ul></li>`
    }).join('')
    return section(label, `<ul class="list kpi-list">${items}</ul>`, gnote, '', { span: 'all' })
  }).join('')
  const rawRows = ([['activity', 'User mới (first_open)', 'new_users'], ['activity', 'User active', 'active_users'], ['activity', 'Tổng DAU các ngày', 'dau_sum'],
    ['activity', 'Lượt hiện quảng cáo', 'imp_total'], ['activity', 'Native', 'imp_native'], ['activity', 'Inter', 'imp_inters'], ['activity', 'App open', 'imp_open'],
    ['activity', 'Reward', 'imp_reward'], ['activity', 'Banner', 'imp_banner'], ['activity', 'Lượt bấm native', 'native_clicks'],
    ['activity', 'User mới thấy paywall', 'paywall_new_users'], ['activity', 'User thấy paywall (cả user cũ)', 'paywall_users'], ['activity', 'User thấy paywall rồi mua', 'paywall_buyers'],
    ['retention', 'Cohort Retention D1', 'cohort_users'], ['retention', 'Quay lại ngày hôm sau', 'd1_users'],
    ['paid', 'Cohort Paid User D7', 'cohort_users'], ['paid', 'Mua trong 7 ngày đầu', 'paid_users'],
    ['revenue', 'Doanh thu ads', 'ad_revenue_usd'], ['revenue', 'Doanh thu IAP gộp', 'iap_gross_usd'], ['revenue', 'Hoàn tiền IAP', 'iap_refund_usd'],
    ['revenue', 'Gói đăng ký mới', 'sub_new_count'], ['revenue', 'Mua đứt mới', 'product_new_count']] as const)
    .map(([p, label, f]) => `<tr><th scope="row">${esc(label)}</th><td class="num">${d.raw[p] ? (f.endsWith('_usd') ? usd(d.raw[p]![f] ?? 0, 2) : num(d.raw[p]![f] ?? 0)) : '—'}</td></tr>`).join('')
    + (a.kpiFeatureEvent && a.kpiHomeEvent ? `<tr><th scope="row">User mới vào Home (${esc(a.kpiHomeEvent)})</th><td class="num">${num(d.raw.home)}</td></tr>` : '')
    + (a.kpiFeatureEvent ? `<tr><th scope="row">${a.kpiHomeEvent ? 'Trong đó' : 'User mới'} có ${esc([a.kpiFeatureEvent].flat().join(', '))}</th><td class="num">${num(d.raw.feature)}</td></tr>` : '')
    + `<tr><th scope="row">Rating mặc định trên Play Console</th><td class="num">${rating == null ? '—' : num(rating, 2)}</td></tr>`
  const act = d.raw.activity
  const sample = act ? `<p class="kpi-sample">Mẫu 7 ngày: <b>${num(act.new_users ?? 0)}</b> user mới, <b>${num(act.active_users ?? 0)}</b> user active.</p>` : ''
  const lede = `<div class="kpi-lede"><p>Thang chính ${esc(a.kpiType)} theo sheet công ty. Ngày UTC: hoạt động ${esc(span(w.activity))}, Retention D1 cài ${esc(span(w.retention))}, Paid D7 cài ${esc(span(w.paid))}, doanh thu ${esc(span(w.revenue))}; lấy ${esc(ago(s.dataAt, v.now))}.</p>${sample}
    <details><summary>Cách tính điểm</summary><p>Chuẩn, trọng số và trần theo trang công ty ngày ${SCALES_AS_OF}. Điểm một chỉ số = trọng số × 100 ÷ tổng trọng số của thang × mức đạt (thực tế ÷ chuẩn; ANR và Crash: chuẩn ÷ thực tế). ${RULE}</p></details>${stale(s, v.now)}</div>`
  const raw = section('Số gốc', `<details><summary>Các số đếm dùng để tính</summary><div class="scroll"><table class="kpi-raw"><tbody>${rawRows}</tbody></table></div></details>`, '', '', { span: 'all' })
  return `<div class="kpi-page">${nav}${lede}${board(`<div class="tiles kpi-tiles">${tiles}</div>` + boardHead('Từng chỉ số') + groups + raw)}</div>`
}

const r1 = (x: number) => Math.round(x * 10) / 10

/** The scores as the pages show them, for Develop tasks (prompts.ts KPI_RULE, owner 20/11: so a task sees what is short
 *  and what to improve) without the pages' 120 KB of CSS. Main scale only, the metrics losing most points first. */
export function kpiJson(v: View, apps = scored()) {
  const s = v.slot<KpiData>('kpi'), data = s?.data
  if (!data) return { error: s?.unset ?? s?.error ?? 'Chưa có số. Điểm KPI lấy mỗi ngày lúc 07:10.' }
  return {
    fetched: s.dataAt ? new Date(s.dataAt).toISOString() : null,
    lastRunError: s.ok ? null : s.error ?? null, // a failed run keeps the numbers of the last good one
    scalesAsOf: SCALES_AS_OF,
    rule: 'Điểm một chỉ số = trọng số × 100 ÷ tổng trọng số của thang × mức đạt (thực tế ÷ chuẩn; ANR và Crash: chuẩn ÷ thực tế). '
      + `${RULE} 100 là vừa đạt mọi chuẩn; attained đã chặn ở trần (cap), đạt trần thì vượt thêm không được điểm.`,
    days: { activity: span(data.windows.activity), retentionCohort: span(data.windows.retention), paidCohort: span(data.windows.paid), revenue: span(data.windows.revenue) },
    apps: apps.flatMap(a => {
      const d = data.apps.find(x => x.key === a.key), sc = scoreApp(v, a, d, data.errors)
      if (!d || !sc) return []
      const tpl = a.kpiType!
      const metrics = METRICS.flatMap(m => {
        const r = score(tpl, m.key, sc.vals[m.key], sc.off)
        return r ? [{ key: m.key, name: m.name, desc: m.desc, value: fmt(m.unit, sc.vals[m.key]), target: target(m.unit, r.spec),
          attained: r.ratio == null ? null : Math.round(r.ratio * 100) / 100, cap: r.spec.cap, points: r1(r.points), max: r1(r.max), lost: r1(Math.max(0, r.max - r.points)),
          note: note(v, a, sc, data, m) }] : []
      }).sort((x, y) => y.lost - x.lost)
      return [{ key: a.key, name: a.name, page: `/report/kpi/${a.key}`, mainScale: tpl,
        totals: Object.fromEntries(TYPES.map(t => [t, r1(sc.t[t].total)])), metrics }]
    }),
  }
}

export const kpi: Module<KpiData> = {
  id: 'kpi', title: 'Điểm KPI', group: 'report', daily: '07:10', timeout: 20 * 60,

  init,

  async collect({ now, signal, db }) {
    if (!APPS.length) throw new NotConfigured('chưa có app trong data/config.json')
    const apps = scored()
    if (!apps.length) throw new NotConfigured('chưa có app nào có kpiType trong data/config.json (docs/config.md)')
    const today = utcDay(now), w = windows(today)
    const qs = queries(apps, today)
    // each query on its own: the agent rewrote a different one in 4 of the first 5 runs (D31), and one refused query must
    // not throw away the other four. All refused (or the call failed): throw, the old numbers stay with the error above
    // 15 min, not the default 10: the agent runs ~15 s a stage (K0: 28 stages, 414 s); Use Feature's per-app stages (§17f)
    // made it 39, and the first run with them was cut at 600 s (19/11). The module's own timeout (20 min) still bounds it.
    const res = await runEql(qs, signal, 15 * 60_000, true)
    const errors = qs.flatMap((q, i) => res[i].error ? [{ part: q.part, error: res[i].error! }] : [])
    if (errors.length === qs.length) throw new Error(errors[0].error)
    const raw = toRaw(apps, qs.flatMap((q, i) => res[i].error ? [] : [{ part: q.part, rows: res[i].rows }]))
    const out: AppData[] = apps.map(a => ({ key: a.key, raw: raw[a.key] }))
    saveRun(db, today, out)
    return { today, windows: w, apps: out, errors }
  },

  panel,

  routes: [{
    method: 'GET', path: '/report/kpi/:key',
    handle: (req, v) => {
      const a = scored().find(x => x.key === req.params.key)
      return a ? { title: `Điểm KPI: ${a.name}`, body: detailPage(v, a), noRefresh: true } // read-only, once a day: a reload only shuts the open "Cách tính điểm" (audit DASH-06)
        : { title: 'Không có app này', body: board(section('Điểm KPI', empty('Không có app này, hoặc app chưa có kpiType trong data/config.json.'), '', '', { span: 'all' })), status: 404, noRefresh: true }
    },
  }, { method: 'GET', path: '/report/kpi.json', handle: (_req, v) => ({ json: kpiJson(v) }) }],

  css: String.raw`
.kpi-sum th, .kpi-sum td { vertical-align: top }
.kpi-sum tbody th { font-weight: 600 }
.kpi-fig { display: block; font-size: var(--text-lg); font-weight: 600; font-variant-numeric: tabular-nums }
.kpi-bar { appearance: none; -webkit-appearance: none; display: block; width: 100%; min-width: 4rem; height: 6px; border: 0; border-radius: var(--radius-pill); background: var(--paper-3); overflow: hidden; margin: var(--space-3xs) 0 }
.kpi-bar::-webkit-progress-bar { background: var(--paper-3); border-radius: var(--radius-pill) }
.kpi-bar.kpi-ok { color: var(--good) } .kpi-bar.kpi-warn { color: var(--warn) } .kpi-bar.kpi-bad { color: var(--bad) }
.kpi-bar.kpi-ok::-webkit-progress-value { background: var(--good) } .kpi-bar.kpi-warn::-webkit-progress-value { background: var(--warn) } .kpi-bar.kpi-bad::-webkit-progress-value { background: var(--bad) }
.kpi-bar.kpi-ok::-moz-progress-bar { background: var(--good) } .kpi-bar.kpi-warn::-moz-progress-bar { background: var(--warn) } .kpi-bar.kpi-bad::-moz-progress-bar { background: var(--bad) }
.kpi-page { display: grid; gap: var(--space-md); min-width: 0 }
.kpi-page > .board { grid-auto-flow: row; align-items: stretch }
/* the app tabs look like the Report's (.report-apps, report/index.ts): a segmented control, not a second kind of tab. Copied, not shared:
   the two modules can be installed apart */
.kpi-apps { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: var(--space-3xs); padding: var(--space-3xs); background: var(--paper-2); border-radius: var(--radius-pill) }
.kpi-apps a { display: flex; align-items: center; justify-content: center; min-height: 40px; padding: 0 var(--space-xs); border-radius: var(--radius-pill); color: var(--muted);
  font-size: var(--text-sm); font-weight: 500; text-decoration: none; white-space: nowrap; transition: background-color var(--dur-micro) var(--ease-out), color var(--dur-micro) var(--ease-out) }
.kpi-apps a[aria-current="page"] { background: var(--accent-soft); color: var(--ink); font-weight: 600 }
@media (hover: hover) { .kpi-apps a:not([aria-current]):hover { background: var(--paper-3); color: var(--ink) } }
@media (min-width: 40rem) { .kpi-apps { justify-self: start; grid-auto-columns: auto } .kpi-apps a { padding: 0 var(--space-lg) } }
@media (pointer: coarse) { .kpi-apps a { min-height: 44px } .kpi-sum tbody th a { display: inline-flex; align-items: center; min-height: 44px } }
.kpi-lede { font-size: var(--text-sm); color: var(--muted); max-width: 90ch }
.kpi-tiles { grid-column: 1 / -1 }
@media (min-width: 48rem) { .kpi-tiles { grid-template-columns: repeat(3, minmax(0, 1fr)) } }
.kpi-tile .tile-name { display: flex; align-items: center; gap: var(--space-xs) }
.kpi-main { box-shadow: inset 0 0 0 2px var(--accent) }
.kpi-tile .sub { margin: 0 }
.kpi-sum .sub { display: block; font-weight: 400 }
.kpi-metric { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--space-xs) var(--space-md); align-items: start }
.kpi-m-name { min-width: 0 }
.kpi-m-name h3 { margin: 0; font-size: var(--text-md); font-weight: 600 }
.kpi-m-name .sub { display: block; overflow-wrap: anywhere }
.kpi-val { font-size: var(--text-lg); font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; text-align: right }
.kpi-chips { grid-column: 1 / -1; list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-xs); font-size: var(--text-xs); font-variant-numeric: tabular-nums }
.kpi-chip { display: grid; gap: var(--space-2xs); align-content: start; min-width: 0; padding: var(--space-xs); border: 1px solid transparent; border-radius: var(--radius-inner); background: var(--mute-bg) }
.kpi-chip.kpi-ok { background: var(--good-bg) } .kpi-chip.kpi-warn { background: var(--warn-bg) } .kpi-chip.kpi-bad { background: var(--bad-bg) }
.kpi-chip.kpi-na { background: none; border: 1px dashed var(--rule-2); color: var(--muted) }
.kpi-chip.kpi-primary { box-shadow: inset 0 0 0 2px var(--accent) }
.kpi-chip-head, .kpi-chip-foot { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 var(--space-xs) }
.kpi-chip-name { font-weight: 600 }
.kpi-chip-foot b { font-weight: 700 }
.kpi-chip.kpi-ok b { color: var(--good) } .kpi-chip.kpi-warn b { color: var(--warn) } .kpi-chip.kpi-bad b { color: var(--bad) }
.kpi-chip .kpi-bar { margin: 0; min-width: 0; height: 5px; background: var(--paper) }
.kpi-chip .kpi-bar::-webkit-progress-bar { background: var(--paper) }
.kpi-over { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2xs) var(--space-xs); margin: 0 }
.kpi-over .pill { color: var(--paper); background: var(--good) }
@media (min-width: 40rem) { .kpi-chip { padding: var(--space-xs) var(--space-sm) } }
@media (min-width: 60rem) {
  .kpi-metric { grid-template-columns: minmax(0, 2fr) 7rem minmax(0, 3fr) }
  .kpi-chips { grid-column: auto }
}
.kpi-stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-sm) var(--space-lg); margin-bottom: var(--space-md) }
@media (min-width: 48rem) { .kpi-stats { grid-template-columns: repeat(4, minmax(0, 1fr)) } }
.kpi-stat { display: grid; align-content: start; min-width: 0 }
.kpi-stat .sub { margin: 0 }
.kpi-stat-top { display: flex; align-items: center; gap: var(--space-xs); font-weight: 600; font-size: var(--text-sm) }
.kpi-dot { width: 9px; height: 9px; border-radius: 50%; flex: none; background: var(--muted) }
.kpi-stat.kpi-ok .kpi-dot { background: var(--good) } .kpi-stat.kpi-warn .kpi-dot { background: var(--warn) } .kpi-stat.kpi-bad .kpi-dot { background: var(--bad) }
.kpi-stat.kpi-miss .kpi-dot { background: none; box-shadow: inset 0 0 0 2px var(--muted) }
.kpi-score { display: inline-grid; grid-template-columns: auto 4rem; align-items: center; gap: var(--space-xs) }
.kpi-score .kpi-bar { margin: 0 }
.kpi-tile .kpi-bar { height: 8px }
.kpi-sample { color: var(--ink-2) } .kpi-sample b { font-variant-numeric: tabular-nums }
.kpi-lede details { margin-top: var(--space-2xs) } .kpi-lede summary { cursor: pointer; color: var(--ink-2) }
.kpi-lede p { margin: 0 }
.kpi-raw th { font-weight: 400 }
`,
}
