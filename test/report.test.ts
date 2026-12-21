import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { APPS } from '../src/config.ts'
import { normEql, parseQueryResults } from '../src/lib/databuckets.ts'
import { chiSquare, movingAvg, outlier, twoProp } from '../src/lib/stats.ts'
import { lineChart, sparkline } from '../src/lib/svg.ts'
import { report, spans } from '../src/modules/report/index.ts'
import { axisUnit, COHORT, cohortPoint, fmtUnit, METRICS, metricsFor, point } from '../src/modules/report/metrics.ts'
import { addDays, bucketDay, cohortQueries, completeDays, eql, formatQueries, pairs, toCohort, toFacts, type Fact } from '../src/modules/report/queries.ts'
import { initStore, saveCohort, saveEvents, saveFacts } from '../src/modules/report/store.ts'

const near = (a: number | null | undefined, b: number, eps = 1e-6) => assert.ok(a != null && Math.abs(a - b) < eps, `${a} ≉ ${b}`)

test('moving average: ratios sum num and den over the window; counts take the mean; gaps', () => {
  const ratio = [{ num: 1, den: 10 }, { num: 9, den: 10 }, { num: 0, den: 80 }]
  near(movingAvg(ratio, 3)[2], 10 / 100) // not the mean of 10%, 90%, 0%
  assert.deepEqual(movingAvg([{ num: 2, den: null }, { num: 4, den: null }, { num: 6, den: null }], 2), [null, 3, 5])
  assert.deepEqual(movingAvg([{ num: 1, den: null }, null, null, { num: 1, den: null }], 4), [null, null, null, null]) // 2 of 4 days < 3/4
})

test('outlier: last value against the 28 days before it', () => {
  const flat = Array.from({ length: 28 }, (_, i) => 100 + (i % 2 ? 1 : -1))
  assert.equal(outlier([...flat, 101]), null)
  assert.ok(outlier([...flat, 130])!.z > 2)
  assert.equal(outlier([...flat.slice(0, 10), 130]), null) // too little history
})

test('chi-square SRM and two-proportion z-test match known values', () => {
  const srm = chiSquare([59635, 59735], [1, 1]) // Idol Set1/Set2, research 2026-11-08: p = 0.77
  near(srm.p, 0.772, 0.005)
  assert.ok(chiSquare([1000, 1300], [1, 1]).p < 1e-8)
  near(chiSquare([10, 10, 10], [1, 1, 1]).p, 1)
  const z = twoProp(100, 1000, 130, 1000)!
  near(z.z, 2.098, 0.01); near(z.p, 0.0359, 0.002)
  assert.equal(twoProp(5000, 50, 300, 1000), null) // numerator above denominator is not a proportion (was NaN)
})

test('Databuckets: bucket label, complete days, facts and cohort cells', () => {
  assert.equal(bucketDay('Thu Nov  5 00:00:00 2026'), '2026-11-05')
  assert.throws(() => bucketDay('2026-11-05'))
  const now = Date.parse('2026-11-08T01:00:00Z')
  const rows = ['Thu Nov  5 00:00:00 2026', 'Fri Nov  6 00:00:00 2026', 'Sat Nov  7 00:00:00 2026', 'Sun Nov  8 00:00:00 2026'].map(time => ({
    time, app_id: 'com.example.idol', event_name: 'ad_revenue', events: 10, users: 5, rev: 1.5, rev_usd: 0 }))
  assert.deepEqual([...completeDays(rows, now)], ['2026-11-06', '2026-11-07']) // first bucket partial, today's still filling
  const facts = toFacts('core', rows, now)
  assert.deepEqual(facts.filter(f => f.day === '2026-11-06').map(f => [f.key, f.value]), [['ad_revenue.users', 5], ['ad_revenue.n', 10], ['ad_revenue.rev', 1.5]])
  const coh = toCohort([
    { time: 'Thu Nov  5 00:00:00 2026', app_id: 'com.example.xcast', retention_day: 0, event_name: 'session_start', users: 1, rev: 0 },
    { time: 'Fri Nov  6 00:00:00 2026', app_id: 'com.example.xcast', retention_day: 1, event_name: 'session_start', users: 40, rev: 0 },
    { time: 'Fri Nov  6 00:00:00 2026', app_id: 'com.example.xcast', retention_day: 1, event_name: 'ad_revenue', users: 30, rev: 2 },
    { time: 'Sun Nov  8 00:00:00 2026', app_id: 'com.example.xcast', retention_day: 0, event_name: 'session_start', users: 9, rev: 0 },
  ], now, [0, 1], ['xcast'])
  // the only covered (complete) day here is 11-06: zero cells first (rd 0 and 1), then the real values
  assert.deepEqual(coh.filter(c => c.cohort === '2026-11-05'), [{ app: 'xcast', cohort: '2026-11-05', rd: 1, users: 0, rev: 0 },
    { app: 'xcast', cohort: '2026-11-05', rd: 1, users: 40 }, { app: 'xcast', cohort: '2026-11-05', rd: 1, rev: 2 }])
  assert.equal(coh.filter(c => c.users === 0 && c.rev === 0).length, 2) // 1 covered day × 2 rd
})

test('metrics: base fact decides "no data"; signed IAP terms; cohort maturity', () => {
  const arpdau = METRICS.find(m => m.id === 'arpdau')!, iap = METRICS.find(m => m.id === 'iap')!, crash = METRICS.find(m => m.id === 'crash_free')!
  const day = new Map([['session_start.users', 100], ['ad_revenue.rev', 4], ['iap_sub_new_success.usd', 3], ['iap_sub_refund_success.usd', 1]])
  assert.deepEqual(point(arpdau, day), { num: 6, den: 100 })
  assert.deepEqual(point(iap, day), { num: 2, den: null })
  assert.equal(point(iap, new Map()), null)             // no DAU row = no data, not 0
  assert.equal(point(crash, day), null)                 // crash metrics need Crashlytics' own base
  assert.deepEqual(point(crash, new Map([['crash.total', 1000], ['crash.users', 3]])), { num: 997, den: 1000 })
  const d7 = COHORT.find(c => c.id === 'd7')!, ltv3 = COHORT.find(c => c.id === 'ltv3')!
  const cells = new Map([[0, { users: 230, rev: 1 }], [1, { users: 50, rev: 0.5 }], [2, { users: 30, rev: 0 }], [3, { users: 20, rev: 0.25 }], [7, { users: 10, rev: 0.1 }]])
  assert.equal(cohortPoint(d7, '2026-11-01', 200, cells, '2026-11-07'), null) // D7 falls on 11-08, not pulled yet
  assert.deepEqual(cohortPoint(d7, '2026-11-01', 200, cells, '2026-11-08'), { num: 10, den: 200 }) // size = first_open, not rd-0 sessions
  assert.deepEqual(cohortPoint(ltv3, '2026-11-01', 200, cells, '2026-11-08'), { num: 1.75, den: 200 })
  const holed = new Map([...cells].filter(([rd]) => rd !== 2))
  assert.equal(cohortPoint(ltv3, '2026-11-01', 200, holed, '2026-11-08'), null) // a day not pulled is not 0 revenue
  assert.equal(cohortPoint(COHORT.find(c => c.id === 'd3')!, '2026-11-01', undefined, cells, '2026-11-08'), null) // no first_open yet
})

test('Databuckets reply: several results; EQL rewrites that are only cosmetic still match', () => {
  const reply = 'blah\nQuery results:\n```json\n[{"data":[["a"],[1]],"eql":"select a from X opt_skip_save"},{"data":[["b"],[2]],"eql":"select b as b from Y"}]\n```'
  const r = parseQueryResults(reply)
  assert.equal(r.length, 2)
  assert.equal(normEql(r[1].eql!), normEql('select b from Y'))
  assert.notEqual(normEql('select a from X since 3 days ago'), normEql('select a from X since 4 days ago'))
  // a reply without the block says what the agent answered, for runEql and Theo dõi's askAll alike
  assert.throws(() => parseQueryResults('**Query results**\n```\napp_id | users\n(no rows returned)\n```'), /không có khối Query results\. Agent trả lời: ".*no rows returned/)
})

test('bigChart: labels in %, the latest day always labelled, the end value, a fixed-size rug', async () => {
  const { bigChart } = await import('../src/lib/svg.ts')
  const days = Array.from({ length: 31 }, (_, i) => `2026-10-${String(i + 1).padStart(2, '0')}`)
  const html = bigChart({ title: 'DAU <x>', days, fmt: v => String(v), markers: [{ day: '2026-10-05', label: 'RC v9' }],
    series: [{ label: 'theo ngày', cls: 'raw', values: days.map((_, i) => i) }, { label: 'MA7', cls: 's1', values: days.map((_, i) => (i < 6 ? null : i - 3)) }] })
  assert.match(html, /aria-label="DAU &#60;x&#62;"/, "the title is escaped")
  assert.match(html, /<span style="left:100\.00%">31\/10<\/span><\/div><\/div>$/, 'the last x label is the last day')
  assert.equal(html.match(/class="bc-x"[^]*/)![0].match(/<span/g)!.length, 11, 'a tick every 3 days over 31: about ten')
  assert.match(html, /class="bc-end"><span style="top:[\d.]+%">27<\/span>/)
  assert.match(html, /class="bc-rug" style="left:13\.33%" title="05\/10: RC v9"/)
  assert.equal(bigChart({ title: '', days, fmt: String, series: [{ label: '', cls: 'raw', values: days.map(() => null) }] }), '<p class="muted">Chưa đủ số liệu để vẽ.</p>')
})

test('Report queries follow the apps: Idol modes only with an idol app, cohorts by pair above 4 apps', () => {
  assert.equal(formatQueries(4).length, 2) // the fixture has Idol: formats and call modes, one call
  const noIdol = formatQueries(4, APPS.filter(a => a.key !== 'idol'))
  assert.equal(noIdol.length, 1)
  assert.doesNotMatch(noIdol[0].eql, /prank_call_start|app_id in \(\)/)
  assert.deepEqual(pairs(['a', 'b', 'c', 'd', 'e']), [['a', 'b'], ['c', 'd'], ['e']])
  const rds = [0, 1]
  // up to 4 apps: the one EQL the owner's hub always sent, byte for byte
  assert.deepEqual(cohortQueries(3, rds).map(q => q.eql), [eql.cohort(3, rds)])
  assert.deepEqual(cohortQueries(3, rds, ['a', 'b', 'c', 'd', 'e']).map(q => q.apps), [['a', 'b'], ['c', 'd'], ['e']])
  const [idolXremote] = cohortQueries(3, rds, ['idol', 'xremote', 'brain', 'xcast', 'x5'])
  assert.match(idolXremote.eql, /app_id in \('com\.example\.xremote', 'com\.example\.idol'\)/)
})

/** Runs each module's collect in a child hub with this config (and a throwaway data folder): what it throws. */
function collectWith(config: object, ids: string[]): Record<string, string> {
  const dir = mkdtempSync(join(tmpdir(), 'hub-test-')), file = join(dir, 'config.json')
  const at = (id: string) => new URL(`../src/modules/${id === 'report' || id === 'track' ? `${id}/index` : id}.ts`, import.meta.url).href
  try {
    writeFileSync(file, JSON.stringify(config))
    const script = `const out = {}
      for (const [id, url] of ${JSON.stringify(ids.map(id => [id, at(id)]))}) {
        try { await (await import(url))[id].collect({ now: Date.now(), signal: AbortSignal.timeout(2000), db: null }); out[id] = 'no throw' }
        catch (e) { out[id] = e.name + ': ' + e.message }
      }
      console.log(JSON.stringify(out))`
    return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, HUB_CONFIG: file, HUB_DATA: dir }, encoding: 'utf8' }))
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

test('a copy that has not set a source up says so (NotConfigured), and calls nothing', () => {
  const ids = ['report', 'track', 'crash', 'rc', 'listing', 'consoles', 'gmail']
  const none = collectWith({}, ids)
  for (const id of ids) assert.equal(none[id], 'NotConfigured: chưa có app trong data/config.json', id)
  // one app, nothing else set up: no Firebase app id, no RC key file, no Play account, no Chrome profile
  const keys = mkdtempSync(join(tmpdir(), 'hub-rc-'))
  try {
    const one = collectWith({ rcKeyDir: keys, apps: [{ key: 'x', name: 'X', pkg: 'com.example.x', rcKey: 'x-rc.json' }] }, ['crash', 'rc', 'consoles', 'gmail'])
    assert.match(one.crash, /^NotConfigured: .*appId/)
    assert.ok(one.rc.startsWith('NotConfigured: ') && one.rc.includes(keys), one.rc)
    assert.match(one.consoles, /^NotConfigured: Play Console cần playDev/)
    assert.match(one.gmail, /^NotConfigured: .*chromeProfiles\.publisher/)
  } finally { rmSync(keys, { recursive: true, force: true }) }
})

test('XCast connect rate = cast_connected ÷ DAU; a day pulled before the event joined the query is no data, not 0%', () => {
  const now = Date.parse('2026-11-08T01:00:00Z'), pkg = 'com.example.xcast'
  const facts = toFacts('appEvents', [
    { time: 'Thu Nov  5 00:00:00 2026', app_id: pkg, event_name: 'cast_connected', events: 1, users: 1 },
    { time: 'Fri Nov  6 00:00:00 2026', app_id: pkg, event_name: 'cast_connected', events: 40, users: 30 },
    { time: 'Sat Nov  7 00:00:00 2026', app_id: pkg, event_name: 'cast_started', events: 9, users: 5 },
    { time: 'Sun Nov  8 00:00:00 2026', app_id: pkg, event_name: 'cast_connected', events: 3, users: 2 },
  ], now, ['xcast'])
  const day = (d: string) => new Map([['session_start.users', 1000], ...facts.filter(f => f.day === d).map(f => [f.key, f.value] as [string, number])])
  const cast = metricsFor('xcast').find(m => m.id === 'connect_cast')!
  assert.deepEqual(point(cast, day('2026-11-06')), { num: 30, den: 1000 })
  assert.deepEqual(point(cast, day('2026-11-07')), { num: 0, den: 1000 }) // pulled, nobody connected: a real 0
  assert.equal(point(cast, new Map([['ev._ran', 1], ['session_start.users', 1000], ['remote_tv_connected.users', 20]])), null)
  assert.ok(!metricsFor('xcast').some(m => m.id === 'connect'))
  assert.ok(metricsFor('xremote').some(m => m.id === 'connect') && !metricsFor('xremote').some(m => m.id === 'connect_cast'))
})

// ───────────── UI audit 01/12, Phase 0: numbers, dates, money, charts (DASH-01…04, 11, 12, 13, 17) ─────────────

test('numbers: money has its unit after the figure; % has fixed decimals and a value under 100% never reads 100%; one axis, one style', () => {
  assert.equal(fmtUnit('usd', 2190), '2.190 US$') // was "$2.190": two dollars and change to a reader used to "$"
  assert.equal(fmtUnit('usd', 32.32), '32,32 US$')
  assert.equal(fmtUnit('usd3', 0.0522), '0,0522 US$')
  assert.deepEqual([0.15, 0.189, 0.121].map(v => fmtUnit('pct', v)), ['15,0%', '18,9%', '12,1%']) // was "15%", "18,9%": the column did not line up
  assert.deepEqual([0.0083, 0.0078, 0.0987, 0.1].map(v => fmtUnit('pct', v)), ['0,83%', '0,78%', '9,87%', '10,0%'], 'small rates keep their second decimal (review 01/12)')
  assert.deepEqual([0.9976, 0.9996, 0.9983].map(v => fmtUnit('pct2', v)), ['99,76%', '99,96%', '99,83%']) // was "99,8%", "100%", "99,8%"
  assert.equal(fmtUnit('pct2', 0.99999), '99,99%')
  assert.equal(fmtUnit('pct2', 1), '100,00%') // a true 100% still reads 100
  const ticks = (u: Parameters<typeof axisUnit>[0], hi: number, step: number) => Array.from({ length: Math.round(hi / step) + 1 }, (_, i) => axisUnit(u, step * i, hi, step))
  assert.deepEqual(ticks('int', 10_000, 2000), ['0', '2K', '4K', '6K', '8K', '10K']) // was "10K" over "8.000", "6.000"…
  assert.deepEqual(ticks('int', 5000, 1000), ['0', '1.000', '2.000', '3.000', '4.000', '5.000'])
  assert.deepEqual(ticks('int', 15_000, 2500 * 2), ['0', '5K', '10K', '15K'])
  assert.deepEqual(ticks('pct2', 1, 0.0005).slice(0, 2), ['0%', '0,05%']) // fixed decimals from the step
  assert.deepEqual([0.994, 0.996, 0.998, 1].map(v => axisUnit('pct2', v, 1, 0.002)), ['99,4%', '99,6%', '99,8%', '100,0%']) // was "99,8%" over "100%"
  assert.deepEqual([0, 0.5, 1, 1.5].map(v => axisUnit('pct2', v / 100, 0.015, 0.005)), ['0%', '0,5%', '1,0%', '1,5%'])
  assert.ok(!ticks('usd', 1200, 400).join().includes('$') && !ticks('usd3', 0.1, 0.02).join().includes('$')) // the unit lives in the figure, not in a 44-unit gutter
})

test('sparkline: the soft area breaks where the line does, not one polygon over a gap', () => {
  const vals = Array.from({ length: 30 }, (_, i) => 100 + i), ma = vals.map((v, i) => (i < 6 || (i >= 15 && i < 18) ? null : v))
  const html = sparkline(vals, ma, 't'), area = html.match(/<path class="area" d="([^"]*)"/)![1]
  assert.equal(area.match(/M/g)!.length, 2) // 6–14 and 18–29
  assert.equal(html.match(/<path class="s1" d="([^"]*)"/)![1].match(/M/g)!.length, 2) // same runs as the line
  assert.equal(sparkline(vals, vals.map(() => null), 't').includes('class="area"'), false)
})

/** One app, 40 days to 30/11 with 10 and 11/11 missing: DAU 3.000 ± 10 (3.100 on the last day), ad revenue 100 (40 on the last day). */
function reportView(dau = (i: number) => 3000 + (i % 2 ? 10 : -10), events: { day: string; label: string }[] = []) {
  const db = new DatabaseSync(':memory:'); initStore(db)
  const facts: Fact[] = []
  for (let i = 0; i < 40; i++) {
    const day = addDays('2026-10-22', i)
    if (day === '2026-11-10' || day === '2026-11-11') continue
    facts.push({ app: 'xremote', day, key: 'session_start.users', value: dau(i) }, { app: 'xremote', day, key: 'ad_revenue.rev', value: i === 39 ? 40 : 100 })
  }
  saveFacts(db, facts); saveEvents(db, events.map(e => ({ app: 'xremote', kind: 'rc', ...e })))
  return { now: Date.parse('2026-12-01T05:00:00Z'), db, csrf: '', slot: () => undefined } as any
}
const GET = (path: string, params: Record<string, string>, v: unknown, d?: string) =>
  (report.routes!.find(r => r.path === path)!.handle({ params, query: new URLSearchParams(d ? { d } : {}) } as any, v as any) as { body: string }).body

test('Report alerts and cards: dates as dd/mm, numbers in vi-VN, the metric named, a deep link to a card that exists; the arrow names its base', () => {
  const v = reportView(i => (i === 39 ? 3100 : 3000 + (i % 2 ? 10 : -10)))
  const al = report.alerts!(undefined, v)
  const iaa = al.find(a => a.text.includes('Doanh thu ads'))!, dauAlert = al.find(a => a.text.includes('DAU'))!
  assert.equal(iaa.text, 'XRemote: Doanh thu ads 30/11 thấp hơn 60% so với MA7 hôm trước') // was "doanh thu ads 2026-11-30 thấp hơn MA7 60%"
  assert.match(dauAlert.text, /^XRemote: DAU 30\/11 là 3\.100, ngoài khoảng MA28 ± 2σ \(cao bất thường\)$/)
  const page = GET('/report/app/:key', { key: 'xremote' }, v)
  for (const a of [iaa, dauAlert]) {
    const [path, id] = a.href!.split('#')
    assert.equal(path, '/report/app/xremote'); assert.ok(page.includes(`id="${id}"`), `${a.href} points at a card the page does not have`)
  }
  assert.equal(iaa.href, '/report/app/xremote#report-iaa')
  // MA7 beside the figure includes today ((6×100+40)/7); the arrow is against the MA7 of the day before, and says so
  assert.match(page, /<span class="muted">MA7 91,43 US\$<\/span>/)
  assert.match(page, /▼60,0%<\/span> <span class="muted">so với MA7 hôm trước 100 US\$<\/span>/)
  assert.match(page, /<span class="muted">so với tuần trước, 23\/11<\/span>/) // names the day it is measured against
  assert.ok(!page.includes('so với MA7<') && !page.includes('so với tuần trước<'))
})

test('Report: days with no number are named on the card and the zoom page (not only a broken line)', () => {
  const v = reportView()
  const note = 'Thiếu số: 10/11, 11/11.', why = ' Đường đứt ở đó; MA7 đứt lâu hơn vì cần có số của 6 trong 7 ngày.'
  assert.ok(GET('/report/app/:key', { key: 'xremote' }, v).includes(`<p class="report-note">${note}</p>`))
  assert.ok(!GET('/report/app/:key', { key: 'xremote' }, v).includes('Đường đứt ở đó'), 'the reason once, on the zoom page')
  assert.ok(GET('/report/app/:key/chart/:id', { key: 'xremote', id: 'dau' }, v, 'all').includes(note + why))
  // Crashlytics starts on 13/11 and skips 21/11: only 21/11 is missing; the days before it began are not
  saveFacts(v.db, Array.from({ length: 18 }, (_, k) => addDays('2026-11-13', k)).filter(d => d !== '2026-11-21')
    .flatMap(day => [{ app: 'xremote', day, key: 'crash.total', value: 1000 }, { app: 'xremote', day, key: 'crash.users', value: 2 }]))
  const card = GET('/report/app/:key', { key: 'xremote' }, v).split('id="report-crash_free"')[1].split('</section>')[0]
  assert.equal(card.match(/Thiếu số: [^.]*\./)![0], 'Thiếu số: 21/11.')
})

test('Report zoom: the key to the lines is on the first screen, markers newest first and none after the last day, sentence case', () => {
  const v = reportView(undefined, [{ day: '2026-11-15', label: 'RC v1' }, { day: '2026-11-28', label: 'RC v2' }, { day: '2026-12-01', label: 'RC v3' }])
  const html = GET('/report/app/:key/chart/:id', { key: 'xremote', id: 'dau' }, v, 'all')
  const first = html.slice(0, html.indexOf('report-zoom-more'))
  assert.match(first, /class="report-zoom-key"><div class="legend">.*MA7.*MA28.*<\/div><span>Vạch dưới trục: ngày publish RC hoặc ra bản mới<\/span>/)
  assert.ok(first.indexOf('report-zoom-key') < first.indexOf('report-zoom-chart'))
  const list = html.slice(html.indexOf('Mốc trong khoảng này'))
  assert.ok(list.indexOf('28/11') > 0 && list.indexOf('28/11') < list.indexOf('15/11'), 'newest first')
  assert.ok(!list.includes('01/12') && !list.includes('RC v3'), 'a marker after the last day is not in the range')
  assert.ok(html.includes('Ngày UTC. <span class="report-hover">Rê chuột lên biểu đồ để xem số từng ngày. </span>Số từng ngày có ở bảng dưới.'))
})

test('Report: a change that rounds to 0,0% has no arrow; the table says the arrow is a relative change', () => {
  const v = reportView(() => 3000)
  const today = report.today!(undefined, v)
  assert.match(today, /<span class="delta muted">0,0%<\/span>/); assert.ok(!today.includes('▲0,0') && !today.includes('▼0,0'))
  assert.match(report.panel!(undefined, v), /Mũi tên là thay đổi tương đối so với MA7 của 7 ngày trước đó, kể cả ở cột %/)
})

// ───────────── UI audit 01/12, Phase 3: Report page (DASH-05…18) ─────────────

test('Report cards: columns balanced for 2, 3, 4 board columns, and no row of a group ends in a hole (DASH-14)', () => {
  assert.deepEqual(spans(4, 3), [6, 6, 6, 6]) // 2×2 at 3 columns, not 3 + 1
  assert.deepEqual(spans(4, 4), [3, 3, 3, 3])
  assert.deepEqual(spans(5, 3), [4, 4, 4, 6, 6]) // the short last row shares the row
  assert.deepEqual(spans(3, 2), [6, 6, 12])
  for (let n = 1; n <= 20; n++) for (const max of [2, 3, 4]) {
    const rows: number[] = [0]
    for (const s of spans(n, max)) { if (rows.at(-1)! + s > 12) rows.push(0); rows[rows.length - 1] += s }
    assert.ok(rows.every(r => r === 12), `${n} cards at ${max}: rows ${rows}`)
  }
})

test('Report app page: chips jump to the groups that exist, the 15 per-format charts are folded and closed, cards sit in balanced cells (DASH-07, 14)', () => {
  const v = reportView()
  saveFacts(v.db, Array.from({ length: 40 }, (_, i) => addDays('2026-10-22', i)).flatMap(day => [{ app: 'xremote', day, key: 'fmt._ran', value: 1 },
    { app: 'xremote', day, key: 'fmt.inters.n', value: 10 }, { app: 'xremote', day, key: 'fmt.inters.rev', value: 1 }]))
  const page = GET('/report/app/:key', { key: 'xremote' }, v)
  const chips = [...page.matchAll(/<a href="#(report-grp-[a-z]+)">([^<]*)<\/a>/g)].map(m => [m[1], m[2]])
  assert.deepEqual(chips, [['report-grp-user', 'Người dùng'], ['report-grp-biz', 'Kinh doanh'], ['report-grp-ads', 'Ads']]) // no crash, cohort or app events here: no chip for them
  for (const [id] of chips) assert.equal(page.split(`id="${id}"`).length, 2, `${id}: exactly one target`)
  const at = page.indexOf('<details class="report-fold">') // no `open`: closed until asked
  assert.ok(at > 0)
  assert.match(page.slice(at), /^<details class="report-fold"><summary><h2>Ads theo format<\/h2><span class="muted">\d+ biểu đồ/)
  for (const id of ['imps_inters', 'ecpm_inters', 'share_inters']) assert.ok(page.indexOf(`id="report-${id}"`) > at, `${id} is a format chart: inside the fold`)
  assert.ok(page.indexOf('id="report-reach"') > 0 && page.indexOf('id="report-reach"') < at, 'the overall ads charts stay above it')
  assert.ok(page.indexOf('id="report-grp-ads"') < at, 'the chip lands on the Ads heading, above the fold')
  assert.match(page, /<div class="report-cell" style="--s2:\d+;--s3:\d+;--s4:\d+"><section class="panel report-chart"/)
  assert.match(page, /class="report-jump"[^>]*><a href="#report-grp-user">/)
  assert.ok(page.indexOf('class="report-apps"') < page.indexOf('class="report-jump"') && page.indexOf('class="report-jump"') < page.indexOf('class="report-lede"'), 'chips right under the app tabs')
})

test('Report read-only pages (app, chart) do not reload themselves (DASH-06); the group page refresh is core/server.ts SLOW, tested in ui.test.ts', () => {
  const v = reportView(), h = (path: string, params: Record<string, string>) => report.routes!.find(r => r.path === path)!.handle({ params, query: new URLSearchParams() } as any, v) as { noRefresh?: boolean }
  assert.equal(h('/report/app/:key', { key: 'xremote' }).noRefresh, true)
  assert.equal(h('/report/app/:key/chart/:id', { key: 'xremote', id: 'dau' }).noRefresh, true)
  assert.equal(h('/report/app/:key', { key: 'nope' }).noRefresh, true) // the 404 has nothing to refresh either
})

test('Report: an app in its first week (7 days or fewer of numbers) has no "week ago" day, and its pages still render (review 01/12)', () => {
  for (const n of [1, 5, 7]) {
    const db = new DatabaseSync(':memory:'); initStore(db)
    saveFacts(db, Array.from({ length: n }, (_, i) => ({ app: 'xremote', day: addDays('2026-11-30', -i), key: 'session_start.users', value: 3000 })))
    const v = { now: Date.parse('2026-12-01T05:00:00Z'), db, csrf: '', slot: () => undefined } as any
    const page = GET('/report/app/:key', { key: 'xremote' }, v) // threw (ddmm of undefined on the week-ago label): a 500 for a new app's whole page
    assert.ok(page.includes('id="report-dau"'), `${n} days: the DAU card`)
    assert.ok(GET('/report/app/:key/chart/:id', { key: 'xremote', id: 'dau' }, v, 'all').length > 0); assert.ok(typeof report.panel!(undefined, v) === 'string')
    assert.ok(!page.includes('so với tuần trước, undefined') && !page.includes('so với tuần trước, <'), 'no week-ago label without a week-ago day')
  }
})

test('Report chart tooltip and run error: ", " between parts, never " · " (DASH-18)', () => {
  const days = Array.from({ length: 10 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`)
  const html = lineChart({ title: 't', days, fmt: String, series: [{ label: 'theo ngày', cls: 'raw', values: days.map((_, i) => i) }, { label: 'MA7', cls: 's1', values: days.map((_, i) => i) }] })
  // Console redesign: gate 19 names the em dash, so the hover text is "dd/mm, series: value" and a missing value says "chưa có", not "—"
  assert.match(html, /<title>01\/11, theo ngày: 0, MA7: 0<\/title>/)
  assert.ok(!html.includes(' · '))
  // the stored error keeps " · " (Hôm nay's plainError splits on it); what Report says of it is Vietnamese pieces joined by commas
  const line = report.panel!({ ok: false, at: Date.parse('2026-12-01T01:00:00Z'), error: 'Số chính: fetch failed · Mốc RC: 503 Service Unavailable' } as any, reportView())
  assert.match(line, /lỗi: Số chính: không kết nối được, Mốc RC: nguồn báo lỗi phía họ \(5xx\)\./)
  assert.ok(!line.includes(' · '))
})

/** An app with 40 days of DAU and new users to 30/11 and D1 cohorts through `d1`: its Retention D1 is the cohort's `d1`. */
function seedD1(db: DatabaseSync, app: string, d1: string) {
  const days = Array.from({ length: 40 }, (_, i) => addDays('2026-10-22', i))
  saveFacts(db, days.flatMap(day => [{ app, day, key: 'session_start.users', value: 1000 }, { app, day, key: 'first_open.users', value: 100 }]))
  saveCohort(db, days.filter(d => d <= d1).map(cohort => ({ app, cohort, rd: 1, users: 12 })))
}

test('Report summary: Retention D1 install day is said once in the column head when apps agree, in the cell when they do not (DASH-10)', () => {
  const v = reportView()
  seedD1(v.db, 'xremote', '2026-11-29'); seedD1(v.db, 'idol', '2026-11-29')
  const same = report.panel!(undefined, v)
  assert.match(same, /<th scope="col" class="num">Retention D1<span class="report-day">cài 29\/11<\/span><\/th>/)
  const inCells = [...same.matchAll(/<span class="report-d">((?:<span[^>]*>[^<]*<\/span>)*)<\/span>/g)].map(m => m[1])
  assert.ok(inCells.length > 8 && inCells.every(c => !c.includes('cài')), 'no install day inside the delta line: "▼18,4% cài 29/11" overflowed its cell at 768 to 840px')
  assert.match(same, /data-label="Retention D1, cài 29\/11"/) // the phone layout has no column head: the label carries it
  assert.ok(!same.includes('</span></span><span class="report-day">cài'), 'the day is not repeated in every cell')
  const w = reportView() // one app a day behind the other
  seedD1(w.db, 'xremote', '2026-11-29'); seedD1(w.db, 'idol', '2026-11-28')
  const differ = report.panel!(undefined, w)
  assert.match(differ, /<th scope="col" class="num">Retention D1<\/th>/)
  assert.match(differ, /<\/span><\/span><span class="report-day">cài 29\/11<\/span>/); assert.match(differ, /<\/span><\/span><span class="report-day">cài 28\/11<\/span>/)
  assert.match(differ, /data-label="Retention D1">/)
})
