import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { APPS, type App } from '../src/config.ts'
import { init, kpi, kpiJson, saveRun, scoreApp } from '../src/modules/kpi/index.ts'
import { queries, toRaw, windows } from '../src/modules/kpi/queries.ts'
import { score, thin, totals, values } from '../src/modules/kpi/score.ts'
import { nativeCtrOf } from '../src/modules/consoles.ts'

const near = (a: number | null | undefined, b: number, eps = 0.05) => assert.ok(a != null && Math.abs(a - b) < eps, `${a} ≉ ${b}`)
const apps: App[] = [
  { key: 'xremote', name: 'XRemote', pkg: 'p.xremote', kpiType: 'Hybrid', kpiFeatureEvent: 'remote_tv_connected' },
  { key: 'xcast', name: 'XCast', pkg: 'p.xcast', kpiType: 'IAA', kpiFeatureEvent: 'cast_started' },
]

test('kpi windows: complete UTC days, cohorts old enough for D1 and D7', () => {
  assert.deepEqual(windows('2026-11-19'), {
    activity: { from: '2026-11-12', to: '2026-11-19' },
    retention: { from: '2026-11-11', to: '2026-11-18' },
    paid: { from: '2026-11-06', to: '2026-11-13' },
    revenue: { from: '2026-10-20', to: '2026-11-19' },
  })
})

test('kpi queries: sent a day early, checked against the real bound; the follow-up stage may come back a day later', () => {
  const qs = queries(apps, '2026-11-19', 'DS')
  assert.deepEqual(qs.map(q => q.part), ['activity', 'feature', 'retention', 'paid', 'revenue'])
  const wins = (e: string) => e.match(/time from '[^']+' to '[^']+'/g)
  const ret = qs.find(q => q.part === 'retention')!, ran = ret.ran as string[]
  // cohort installed 11–17/11 (sent a day early); its day-1 return looked for through 18/11 (sent as is)
  assert.deepEqual(wins(ret.eql), Array(2).fill("time from '2026-11-11 00:00:00' to '2026-11-16 23:59:59'").concat("time from '2026-11-11 00:00:00' to '2026-11-18 23:59:59'"))
  assert.deepEqual(ran.map(wins), [
    Array(2).fill("time from '2026-11-11 00:00:00' to '2026-11-17 23:59:59'").concat("time from '2026-11-11 00:00:00' to '2026-11-19 23:59:59'"), // moved
    Array(2).fill("time from '2026-11-11 00:00:00' to '2026-11-17 23:59:59'").concat("time from '2026-11-11 00:00:00' to '2026-11-18 23:59:59'"), // as sent
  ])
  // single-window queries have one accepted form, every window moved a day
  assert.deepEqual((qs[0].ran as string[]).map(wins), [Array(11).fill("time from '2026-11-12 00:00:00' to '2026-11-18 23:59:59'")])
  for (const q of qs) for (const r of q.ran as string[]) assert.equal(q.eql.replace(/to '[^']+'/g, ''), r.replace(/to '[^']+'/g, '')) // only the `to` differs
  assert.equal(qs[0].eql.split(' | ').length, 13) // the scorecard's activity text, stage for stage ($9, STEP 4 …), plus new users who saw the paywall
  assert.ok(qs[0].eql.includes("app_id in ('p.xremote', 'p.xcast')"))
  // no app with a feature event: no feature query (`event_name in ()` would fail the whole call)
  assert.deepEqual(queries(apps.map(a => ({ ...a, kpiFeatureEvent: undefined })), '2026-11-19', 'DS').map(q => q.part), ['activity', 'retention', 'paid', 'revenue'])
})

test('kpi toRaw: rows by package; no row for the app is no number', () => {
  const raw = toRaw(apps, [
    { part: 'activity', rows: [{ app_id: 'p.xcast', new_users: 10 }] },
    { part: 'feature', rows: [{ app_id: 'p.xremote', new_users: 50, feature_0: 7 }] },
  ])
  assert.equal(raw.xremote.feature, 7)
  assert.equal(raw.xremote.home, undefined) // no kpiHomeEvent: Use Feature divides by every new user
  assert.equal(raw.xcast.feature, undefined)
  assert.equal(raw.xcast.activity!.new_users, 10)
  assert.equal(raw.xremote.activity, undefined)
})

// plan §17f: XCast's features are cast, mirror and remote; the rate is over new users who reached Home
const homed: App[] = [
  { ...apps[0], kpiHomeEvent: 'enter_screen_home' },
  { key: 'brain', name: 'Brainova', pkg: 'p.brain', kpiType: 'Hybrid' }, // no feature event: no stages, no number
  { ...apps[1], kpiFeatureEvent: ['cast_started', 'mirror_start_result', 'remote_key_pressed'], kpiHomeEvent: 'enter_screen_home' },
]

test('kpi feature query: each app its own events among its own Home users, merged by app', () => {
  const f = queries(homed, '2026-11-19', 'DS').find(q => q.part === 'feature')!
  const st = f.eql.split(' | ')
  assert.equal(st.length, 2 + 3 + 3 + 1)
  // XRemote (i 0): home list $2, home count $3, feature $4 among $2; XCast (i 1): $5, $6, $7 among $5
  assert.ok(st[2].startsWith("select app_id, user_pseudo_id from DS where app_id in ('p.xremote') regex_off and event_name in ('enter_screen_home') regex_off and include $0.user_pseudo_id"))
  assert.ok(st[4].includes("app_id in ('p.xremote') regex_off and event_name in ('remote_tv_connected') regex_off and include $2.user_pseudo_id"))
  assert.ok(st[7].includes("app_id in ('p.xcast') regex_off and event_name in ('cast_started', 'mirror_start_result', 'remote_key_pressed') regex_off and include $5.user_pseudo_id"))
  assert.equal(st[8], 'select $1.app_id as app_id, sum($1.new_users) as new_users desc, $3.home_users as home_0, $4.feature_users as feature_0, $6.home_users as home_1, $7.feature_users as feature_1 from STEP 1')
  assert.ok(!st.slice(2).some(x => x.includes("'p.brain'"))) // only in the new-user stages
  // an app with no Home event: its feature users among every new user ($0)
  const noHome = queries([apps[1]], '2026-11-19', 'DS').find(q => q.part === 'feature')!.eql.split(' | ')
  assert.ok(noHome[2].includes("event_name in ('cast_started') regex_off and include $0.user_pseudo_id"))

  // feature_1 dropped by the engine (0 for every app): 0 users, a number; the rate over Home users, not new users
  const raw = toRaw(homed, [{ part: 'activity', rows: [{ app_id: 'p.xcast', new_users: 1000 }] },
    { part: 'feature', rows: [{ app_id: 'p.xremote', new_users: 500, home_0: 400, feature_0: 100 }, { app_id: 'p.xcast', new_users: 1000, home_1: 700 }] }])
  assert.deepEqual([raw.xremote.home, raw.xremote.feature, raw.xcast.home, raw.xcast.feature, raw.brain.feature], [400, 100, 700, 0, undefined])
  near(values({ ...raw.xremote, activity: { new_users: 500 } }, null, null).feature_use, 0.25, 1e-12)
  assert.equal(values(raw.xcast, null, null).feature_use, 0)
  assert.equal(values({ ...raw.xcast, home: 0 }, null, null).feature_use, null) // nobody reached Home: no rate
})

test('kpi score: band, lower-is-better, every metric capped at the sheet’s Max (page 25/11)', () => {
  near(score('IAA', 'fs_share_r', 0.35)!.ratio, 1)
  near(score('IAA', 'fs_share_r', 0.15)!.ratio, 0.5)
  near(score('IAA', 'fs_share_r', 0.8)!.ratio, 0.5)
  near(score('IAA', 'crash', 0.004)!.ratio, 0.5)
  near(score('IAA', 'crash', 0.001)!.ratio, 1) // twice as good still 100%
  const imp = score('IAA', 'impdau', 24)! // money: 130% at most, the real 200% kept for the page
  near(imp.ratio, 1.3); near(imp.raw, 2); near(imp.points, 1.3 * 200 / 13)
  near(imp.max, 200 / 13, 1e-9)
  near(score('IAA', 'paywall_show', 0.7)!.ratio, 1) // reach: 100%
  near(score('Hybrid', 'fs_share_r', 0.6)!.ratio, 1)
  near(score('IAP', 'sub_share', 0.9)!.ratio, 1)
  near(score('IAP', 'impdau_np', 10)!.ratio, 1) // the IAP scale's IMPDAU: 100%, Hybrid's: 130%
  near(score('Hybrid', 'impdau', 16)!.ratio, 1.3)
  near(score('IAP', 'renew_12', 1)!.ratio, 1.3) // Max blank on the sheet: 130%
  assert.equal(score('IAA', 'paywall_cvr', 0.1), null) // not on that scale
  assert.equal(score('IAA', 'd1', null)!.points, 0)
})

test('kpi thin sample: under 1.000 users (100 orders) a metric sits out and the scale’s others share its points', () => {
  const raw = { activity: { active_users: 800, new_users: 5000, paywall_users: 900, dau_sum: 900, imp_total: 9000 },
    retention: { cohort_users: 4000, d1_users: 400 }, revenue: { sub_new_count: 12, product_new_count: 21 } }
  const off = thin(raw)
  assert.deepEqual([...off.keys()], ['impdau', 'impdau_np', 'fs_share_r', 'native_ctr', 'paywall_cvr', 'sub_share'])
  assert.deepEqual(off.get('sub_share'), { n: 33, unit: 'giao dịch mới', min: 100 })
  const d1 = score('IAA', 'd1', 0.1, off)!
  near(d1.max, 200 / 9, 1e-9) // IAA's 13 weights less impdau (2), fs_share_r (1), native_ctr (1)
  const ip = score('IAA', 'impdau', 10, off)!
  assert.deepEqual([ip.off, ip.max, ip.ratio, ip.points], [true, 0, null, 0])
  const t = totals(values(raw, null, null), off)
  assert.deepEqual(t.IAA.off, ['impdau', 'fs_share_r', 'native_ctr'])
  assert.ok(!t.IAA.missing.includes('impdau')) // sat out, not missing
  assert.deepEqual(t.IAP.off, ['paywall_cvr', 'sub_share', 'impdau_np'])
  // no row: not thin (the metric has no number instead); a feature count over too few Home users is thin
  assert.equal(thin({}).size, 0)
  assert.deepEqual(thin({ feature: 50, home: 300 }).get('feature_use'), { n: 300, unit: 'user vào Home', min: 1000 })
})

// The scorecard's own Databuckets rows of 2026-11-25 (window 18–24/11) for XRemote (SV21) and XCast (SV27): with the
// page's caps (25/11) its rule gives 58,3 Hybrid and 69,8 IAA while the 4 quality numbers are missing (plan §17i).
const XREMOTE = { activity: { active_users: 13894, dau_sum: 19879, imp_inters: 2, imp_native: 26201, imp_open: 47302, imp_reward: 154, imp_total: 73692, native_clicks: 3444, new_users: 11474, paywall_buyers: 18, paywall_users: 6969 },
  retention: { cohort_users: 11129, d1_users: 1601 }, paid: { cohort_users: 6537, paid_users: 16 }, revenue: { ad_revenue_usd: 1261.849957961143, iap_revenue_usd: 320.49505, product_new_count: 21, sub_new_count: 12 } }
const XCAST = { activity: { active_users: 67316, dau_sum: 82976, imp_inters: 26833, imp_native: 406489, imp_open: 124176, imp_reward: 3129, imp_total: 688938, native_clicks: 45551, new_users: 62674, paywall_buyers: 136, paywall_users: 41083 },
  retention: { cohort_users: 57478, d1_users: 6416 }, paid: { cohort_users: 18848, paid_users: 51 }, revenue: { ad_revenue_usd: 12485.986556826178, iap_revenue_usd: 2143.32517, product_new_count: 119, sub_new_count: 80 } }

test('kpi totals match the company page on its own rows', () => {
  // Tỷ lệ thấy paywall is the hub's own since 20/11 (new users who saw it ÷ new users): the page's rows have no such count,
  // so it has no number here, and every other metric must still give the page's total less the page's paywall points
  const pw = (row: typeof XREMOTE, tpl: 'IAA' | 'Hybrid' | 'IAP') => score(tpl, 'paywall_show', row.activity.paywall_users / row.activity.active_users)!.points
  const r = totals(values(XREMOTE, null, null), thin(XREMOTE))
  near(r.Hybrid.total, 58.3 - pw(XREMOTE, 'Hybrid'))
  assert.deepEqual(r.Hybrid.missing, ['anr', 'crash', 'rating', 'feature_use', 'paywall_show'])
  // 33 new orders in 30 days: Subscription share sits out of IAP. Trial-to-Paid and renewals stay missing here (the page
  // counts them by order id, plan §17i C5), so the IAP total is not the page's
  assert.deepEqual(r.IAP.off, ['sub_share'])
  assert.deepEqual(r.IAP.missing, ['anr', 'crash', 'rating', 'feature_use', 'paywall_show', 'trial_paid', 'renew_12', 'renew_23'])
  const x = totals(values(XCAST, null, null), thin(XCAST))
  near(x.IAA.total, 69.8 - pw(XCAST, 'IAA'))
  assert.deepEqual(x.IAA.off, [])
  // capped: D1 11,2% against 8% counts 130%, Paid D7 0,27% against 0,05% too
  near(score('IAA', 'paid_d7', values(XCAST, null, null).paid_d7)!.ratio, 1.3)
  // the 4 quality numbers at or past target add their full 4/14 of 100
  const full = totals(values({ ...XREMOTE, feature: 5000, home: 9000 }, { crash: 0.001, anr: 0.001 }, 4.6), thin(XREMOTE))
  near(full.Hybrid.total, 58.3 - pw(XREMOTE, 'Hybrid') + 300 / 14 + 100 / 14 * (5000 / 9000) / 0.85)
  assert.equal(full.Hybrid.lost[0][0], 'impdau') // 3,71 against 8: the biggest loss
  // over new users: 3.000 of 11.474 new users saw it = 26,1% against Hybrid's 60%
  near(values({ activity: { ...XREMOTE.activity, paywall_new_users: 3000 } }, null, null).paywall_show, 3000 / 11474, 1e-12)
})

test('kpi values: a row without a field counts 0, no row at all is no number; crash and ANR as given', () => {
  const v = values({ activity: { new_users: 100, imp_total: 50 } }, { crash: 0.005, anr: 0.002 }, null)
  assert.equal(v.native_ctr, null) // imp_native 0: no denominator
  assert.equal(v.fs_share_r, 0)
  assert.equal(v.d1, null)
  near(v.crash, 0.005, 1e-12); near(v.anr, 0.002, 1e-12)
  assert.equal(v.feature_use, null) // no feature count: the app declared no event
})

// owner 20/11: crash and ANR are Play Console's user-perceived rates, which `consoles` keeps in % (0.32 = 0,32%)
test('kpi crash and ANR from the Play Console reading, not Crashlytics; none read is no number', () => {
  const db = new DatabaseSync(':memory:'); init(db)
  const consoles = { ok: true, at: 1, data: { vitals: [{ key: 'xremote', account: 'a', crash: 0.08, anr: 0.32 }, { key: 'xcast', account: 'a', crash: null, anr: null, error: 'Play: hết giờ' }] } }
  const v = { now: Date.now(), db, csrf: '', slot: (id: string) => id === 'consoles' ? consoles : undefined } as any
  const x = scoreApp(v, apps[0], { key: 'xremote', raw: {} })!.vals
  near(x.crash, 0.0008, 1e-12); near(x.anr, 0.0032, 1e-12)
  near(score('Hybrid', 'anr', x.anr)!.ratio, 0.9375, 1e-9) // 0,3% target ÷ 0,32%
  const y = scoreApp(v, apps[1], { key: 'xcast', raw: {} })!.vals
  assert.deepEqual([y.crash, y.anr], [null, null])
  saveRun(db, '2026-11-20', [{ key: 'xremote', raw: {} }])
  assert.equal(db.prepare(`select count(*) n from kpi_values where key in ('crash', 'anr')`).get()!.n, 0) // the console's, not stored here
})

test('kpi values: the hub’s revenue row (gross and refund, no net) gives the page’s IAP share; a dropped column is 0', () => {
  near(values({ revenue: { ad_revenue_usd: 800, iap_gross_usd: 250, iap_refund_usd: 50 } }, null, null).iap_share, 0.2, 1e-12)
  near(values({ revenue: { ad_revenue_usd: 800, iap_gross_usd: 200 } }, null, null).iap_share, 0.2, 1e-12)
  near(values({ retention: { cohort_users: 100 } }, null, null).d1, 0, 1e-12) // nobody came back: the sum is dropped
})

test('kpi refused query: its metrics take the last stored number and that day, not 0 points; never stored is still no number', () => {
  const db = new DatabaseSync(':memory:'); init(db)
  const v = { now: Date.now(), db, csrf: '', slot: () => undefined } as any
  saveRun(db, '2026-11-19', [{ key: 'xremote', raw: { retention: { app_id: 'p.xremote', cohort_users: 1000, d1_users: 150 } } }])
  const errors = [{ part: 'retention' as const, error: 'Databuckets: agent đã đổi EQL (truy vấn 3)' }]
  const sc = scoreApp(v, apps[0], { key: 'xremote', raw: {} }, errors)!
  near(sc.vals.d1, 0.15, 1e-12); assert.equal(sc.old.d1, '2026-11-19'); assert.ok(!sc.t.Hybrid.missing.includes('d1'))
  assert.equal(scoreApp(v, apps[0], { key: 'xremote', raw: {} })!.vals.d1, null) // nothing refused: nothing carried
  assert.equal(scoreApp(v, apps[1], { key: 'xcast', raw: {} }, errors)!.vals.d1, null) // never stored
})

test('kpi JSON for Develop tasks: main scale only, the metrics losing most first, a carried number says its day', () => {
  const db = new DatabaseSync(':memory:'); init(db)
  saveRun(db, '2026-11-19', [{ key: 'xremote', raw: { retention: { app_id: 'p.xremote', cohort_users: 1000, d1_users: 60 } } }])
  const data = { today: '2026-11-20', windows: windows('2026-11-20'), errors: [{ part: 'retention' as const, error: 'Databuckets: agent đã đổi EQL (truy vấn 3)' }],
    apps: [{ key: 'xremote', raw: { activity: { app_id: 'p.xremote', new_users: 100, active_users: 1000, dau_sum: 1000, imp_total: 4000 } } }] }
  const v = { now: Date.now(), db, csrf: '', slot: (id: string) => id === 'kpi' ? { ok: true, at: 1, dataAt: 1, data } : undefined } as any
  const j = kpiJson(v, apps) as any
  const x = j.apps[0]
  assert.equal(j.apps.length, 1) // XCast has no data: left out
  assert.equal(x.mainScale, 'Hybrid'); assert.deepEqual(Object.keys(x.totals), ['IAA', 'Hybrid', 'IAP'])
  assert.ok(x.metrics.every((m: any, i: number, a: any[]) => i === 0 || a[i - 1].lost >= m.lost))
  assert.ok(!x.metrics.some((m: any) => m.key === 'paywall_cvr')) // not on the Hybrid scale
  const d1 = x.metrics.find((m: any) => m.key === 'd1')
  assert.equal(d1.value, '6,00%'); assert.equal(d1.target, '> 12%'); assert.equal(d1.attained, 0.5); assert.match(d1.note, /Dùng số lấy ngày 19\/11/)
  assert.match((kpiJson({ ...v, slot: () => undefined }) as any).error, /Chưa có số/)
})

// plan §17g: the CTR chart of a saved AdMob report, compared by App, as the bridge reads it (20/11)
test('kpi Native CTR from AdMob: the CTR chart’s legend by app; AdMob wins over Databuckets', () => {
  const page = ['Impressions', 'Top Apps by Estimated earnings', 'arrow_drop_down', 'Live Idol Video Call & Chat (Android)', ':', '2.67M',
    'CTR', 'Top Apps by Estimated earnings', 'arrow_drop_down', 'mode_edit', 'more_vert',
    'Live Idol Video Call & Chat (Android)', ':', '11.19%', 'Brainova: IQ Test & Logic Game (Android)', ':', '5.58%',
    'XCast: TV Cast & Screen Mirror (Android)', ':', '8.24%', 'XRemote: Universal TV Remote (Android)', ':', '10.26%',
    'Observed eCPM', 'Top Ad units by Estimated earnings', 'native_collapsible', ':', '$1.18'].join('\n')
  const mine: App[] = [{ key: 'idol', name: 'Idol Call', storeTitle: 'Live Idol', pkg: 'p.idol' }, { key: 'xcast', name: 'XCast', pkg: 'p.xcast' },
    { key: 'xremote', name: 'XRemote', pkg: 'p.xremote' }, { key: 'brain', name: 'Brainova', pkg: 'p.brain' }, { key: 'other', name: 'Other', pkg: 'p.o' }]
  assert.deepEqual(nativeCtrOf(page, mine), { idol: 0.1119, xcast: 0.0824, xremote: 0.1026, brain: 0.0558 }) // impressions and eCPM ignored
  assert.deepEqual(nativeCtrOf(page.replace('CTR\nTop Apps', 'CTR\nTop Ad units'), mine), {}) // chart not compared by App
  assert.deepEqual(nativeCtrOf(page, [{ key: 'x', name: 'X', pkg: 'p' }]), {}) // "x" is in several names: no guess
  const act = { activity: { native_clicks: 31504, imp_native: 2786592 } }
  near(values(act, null, null).native_ctr, 0.0113, 1e-4)
  assert.equal(values(act, null, null, 0.1119).native_ctr, 0.1119)
})

// UI audit 01/12 DASH-04: money on the hub is "2.190 US$" (unit after the figure), never "$2.190" or a bare figure under "(USD)"
test('kpi detail page: the dollar rows carry their unit after the figure', () => {
  Object.assign(APPS.find(a => a.key === 'xremote')!, { kpiType: 'Hybrid' }) // the fixture config scores no app; this process is this file's own
  const db = new DatabaseSync(':memory:'); init(db)
  const data = { today: '2026-11-20', windows: windows('2026-11-20'), apps: [{ key: 'xremote', raw: { activity: { app_id: 'p.xremote', new_users: 100, active_users: 1000, dau_sum: 1000, imp_total: 4000 },
    revenue: { app_id: 'p.xremote', ad_revenue_usd: 1261.849957961143, iap_gross_usd: 2190, iap_refund_usd: 50, sub_new_count: 12 } } }] }
  const v = { now: Date.now(), db, csrf: '', slot: (id: string) => id === 'kpi' ? { ok: true, at: 1, dataAt: 1, data } : undefined } as any
  const page = (kpi.routes![0].handle({ params: { key: 'xremote' }, query: new URLSearchParams() } as any, v) as { body: string }).body
  assert.match(page, /<th scope="row">Doanh thu ads<\/th><td class="num">1\.261,85 US\$<\/td>/)
  assert.match(page, /<th scope="row">Doanh thu IAP gộp<\/th><td class="num">2\.190,00 US\$<\/td>/)
  assert.match(page, /<th scope="row">Gói đăng ký mới<\/th><td class="num">12<\/td>/) // counts stay plain
  assert.ok(!page.includes('(USD)'))
})

// ───────────── UI audit 01/12, Phase 3: KPI table on the Report page and the detail page (DASH-05, 06, 14, 16, 18) ─────────────

function kpiView() {
  Object.assign(APPS.find(a => a.key === 'xremote')!, { kpiType: 'Hybrid' })
  const db = new DatabaseSync(':memory:'); init(db)
  const data = { today: '2026-11-20', windows: windows('2026-11-20'), apps: [{ key: 'xremote', raw: { activity: { app_id: 'p.xremote', new_users: 9120, active_users: 40000, dau_sum: 40000, imp_total: 100000 } } }] }
  const s = { ok: true, at: 1, dataAt: 1, data }
  return { s, v: { now: Date.now(), db, csrf: '', slot: (id: string) => id === 'kpi' ? s : undefined } as any }
}

test('kpi table on /report: the whole row, restacks on a phone with the score second so it sits on the name row (DASH-05, 14)', () => {
  const { s, v } = kpiView()
  const html = kpi.panel!(s as any, v)
  assert.match(html, /<section class="panel span-all kpi-panel" id="kpi">/) // was span-2: a third to a half of the row empty
  assert.match(html, /<table class="kpi-sum restack">/)
  const head = html.match(/<thead><tr>(.*?)<\/tr><\/thead>/)![1]
  assert.deepEqual([...head.matchAll(/<th[^>]*>([^<]*)/g)].map(m => m[1]), ['App, thang chính', 'Điểm', 'User mới', 'IAA', 'Hybrid', 'IAP', 'Thiếu số'])
  const row = html.match(/<tbody><tr>([\s\S]*?)<\/tr>/)![1]
  assert.match(row, /^<th scope="row"><a href="\/report\/kpi\/xremote">XRemote<\/a> <span class="pill info">Hybrid<\/span><\/th>\s*<td class="num"><span class="kpi-score">/) // the score is the cell after the name
  assert.deepEqual([...row.matchAll(/data-label="([^"]*)"/g)].map(m => m[1]), ['User mới', 'IAA', 'Hybrid', 'IAP', 'Thiếu số']) // each labelled cell says what it is when the head is hidden
  assert.equal(row.split('<td').length - 1, 6) // the six cells after the name
  Object.assign(APPS.find(a => a.key === 'idol')!, { kpiType: 'IAA' }) // scored but no number yet: one cell across the six, left-aligned (wrap), not the second grid cell
  assert.match(kpi.panel!(s as any, v), /<td class="muted wrap" colspan="6">Chưa có số/)
})

test('kpi detail page: the title has no middle dot, the tabs are the Report\'s, and a read-only page does not reload itself (DASH-06, 18)', () => {
  const { v } = kpiView()
  const r = kpi.routes![0].handle({ params: { key: 'xremote' }, query: new URLSearchParams() } as any, v) as { title: string; body: string; noRefresh?: boolean }
  assert.equal(r.title, 'Điểm KPI: XRemote')
  assert.equal(r.noRefresh, true)
  assert.match(r.body, /<nav class="kpi-apps" aria-label="App"><a href="\/report\/kpi\/xremote" aria-current="page">XRemote<\/a>/)
  const css = kpi.css!
  assert.match(css, /\.kpi-apps \{[^}]*border-radius: var\(--radius-pill\)/) // the segmented control of .report-apps, not a purple pill on its own
  assert.match(css, /@media \(pointer: coarse\) \{[^}]*\.kpi-apps a \{ min-height: 44px \}[^}]*\.kpi-sum tbody th a/) // touch: tabs and the table's app links are 44px
  assert.equal((kpi.routes![0].handle({ params: { key: 'nope' }, query: new URLSearchParams() } as any, v) as { noRefresh?: boolean }).noRefresh, true) // the 404 too
})
