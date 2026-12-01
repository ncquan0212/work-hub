// The five EQL of the company KPI scorecard (artifact MNhF4nZCod3yXRnRqV6FWt, its Databuckets dashboard 9157 "KPI
// Scorecard (Claude)", read 2026-11-19; plan §17, D31), narrowed to this hub's apps. The text is the scorecard's, stage for
// stage, so the numbers match the company page. What changes: the app list, the feature events, the days; how a window's
// end is written (see queries()); and the last stage of retention, paid and revenue, which on the page wraps each sum
// in `fx2(\`return x or 0\`)`: the agent rewrote that Lua (K0 probe 19/11), so the stage returns the plain sums and
// score.ts counts a missing sum as 0 and takes IAP net of refunds itself, as the page does. Activity keeps the page's
// download_success stage (Vidora's feature): dropping it would renumber every `$n`.
// Use Feature is the hub's own (plan §17f, owner 19/11): new users who reached Home and used any main feature, ÷ new users
// who reached Home. The page divides by every new user; an app with no `kpiHomeEvent` still does. Activity has one stage of
// the hub's own before its merge: new users who saw the paywall (owner 20/11).
// The owner's token cannot open dashboard 9157 (probe 19/11), so the hub runs the text through runEql, not the widgets.
import type { App } from '../../config.ts'
import { DATASET, type Query, type Row } from '../../lib/databuckets.ts'
import { addDays } from '../../lib/days.ts'

const list = (xs: string[]) => xs.map(x => `'${x.replace(/'/g, '')}'`).join(', ')

/** Each window as [from, to): days before today (UTC), `to` exclusive. Activity 7 complete days; D1 cohort installed 8 → 2
 *  days ago (its day-1 return is looked for up to yesterday); Paid D7 cohort installed 13 → 7 days ago (purchases up to
 *  yesterday); revenue 30 days. The queries and the page's labels both read these. */
const W = { activity: [7, 0], retention: [8, 1], paid: [13, 6], revenue: [30, 0] } as const

export function windows(today: string) {
  const w = ([a, b]: readonly [number, number]) => ({ from: addDays(today, -a), to: addDays(today, -b) })
  return { activity: w(W.activity), retention: w(W.retention), paid: w(W.paid), revenue: w(W.revenue) }
}
export type Windows = ReturnType<typeof windows>

// Columns a result must have. Only those every app has: the engine drops a column that is empty for every row (a sum
// with nothing to add), and score.ts counts a missing field of an existing row as 0.
export const COLS = {
  activity: ['app_id', 'new_users', 'active_users', 'dau_sum'],
  feature: ['app_id', 'new_users'], // plus home_<i>, feature_<i> per app (featured()), dropped when 0 for every app
  retention: ['app_id', 'cohort_users'],
  paid: ['app_id', 'cohort_users'],
  revenue: ['app_id'],
}
export type Part = keyof typeof COLS
export const PARTS = Object.keys(COLS) as Part[]

/** `t(a, b)`: from a days before today to b days before today. `u(a, b)`: the same for a follow-up stage (the day-1
 *  return of the D1 cohort, the first-week purchases of the D7 cohort), whose end may come back a day later (queries()). */
function stages(part: Part, DS: string, apps: App[], t: (a: number, b: number) => string, u = t) {
  const A = list(apps.map(a => a.pkg))
  switch (part) {
    case 'activity': return [
      `select app_id as app_id, count_distinct(user_pseudo_id) as new_users from ${DS} where app_id in (${A}) regex_off and event_name in ('first_open') regex_off ${t(...W.activity)}`,
      `select app_id as app_id, user_pseudo_id as user_pseudo_id from ${DS} where app_id in (${A}) regex_off and event_name in ('first_open') regex_off ${t(...W.activity)}`,
      `select app_id as app_id, count_distinct(user_pseudo_id) as new_users_downloaded from ${DS} where app_id in (${A}) regex_off and event_name in ('download_success') regex_off and include $1.user_pseudo_id ${t(...W.activity)}`,
      `select app_id as app_id, count_distinct(user_pseudo_id) as active_users from ${DS} where app_id in (${A}) regex_off and event_name in ('session_start', 'app_foreground') regex_off ${t(...W.activity)}`,
      `select app_id as app_id, count_distinct(user_pseudo_id) as day_users from ${DS} where app_id in (${A}) regex_off and event_name in ('session_start', 'app_foreground') regex_off bucket 1 day ${t(...W.activity)}`,
      `select $4.app_id as app_id, sum($4.day_users) as dau_sum from STEP 4`,
      `select app_id as app_id, count() as imp_total, count_with_filter(k1) as imp_native, count_with_filter(k2) as imp_inters, count_with_filter(k3) as imp_open, count_with_filter(k4) as imp_reward, count_with_filter(k5) as imp_banner from ${DS} where app_id in (${A}) regex_off and event_name in ('ad_revenue') regex_off filter k1 ads_format in ('native') regex_off filter k2 ads_format in ('inters') regex_off filter k3 ads_format in ('open') regex_off filter k4 ads_format in ('reward') regex_off filter k5 ads_format in ('banner') regex_off ${t(...W.activity)}`,
      `select app_id as app_id, count() as native_clicks from ${DS} where app_id in (${A}) regex_off and event_name in ('ads_click') regex_off and ads_format in ('native') regex_off ${t(...W.activity)}`,
      `select app_id as app_id, count_distinct(user_pseudo_id) as paywall_users from ${DS} where app_id in (${A}) regex_off and event_name in ('iap_purchase_show') regex_off ${t(...W.activity)}`,
      `select app_id as app_id, user_pseudo_id as user_pseudo_id from ${DS} where app_id in (${A}) regex_off and event_name in ('iap_purchase_show') regex_off ${t(...W.activity)}`,
      `select app_id as app_id, count_distinct(user_pseudo_id) as paywall_buyers from ${DS} where app_id in (${A}) regex_off and event_name in ('iap_purchase_success', 'iap_sub_new_success', 'iap_product_new_success') regex_off and include $9.user_pseudo_id ${t(...W.activity)}`,
      // the hub's own stage (owner 20/11): Tỷ lệ thấy paywall is new users who saw it ÷ new users, not ÷ every active user
      // as on the page. Last before the merge, so no `$n` above moves
      `select app_id as app_id, count_distinct(user_pseudo_id) as paywall_new_users from ${DS} where app_id in (${A}) regex_off and event_name in ('iap_purchase_show') regex_off and include $1.user_pseudo_id ${t(...W.activity)}`,
      `select $0.app_id as app_id, sum($0.new_users) as new_users desc, $2.new_users_downloaded as new_users_downloaded, $3.active_users as active_users, $5.dau_sum as dau_sum, $6.imp_total as imp_total, $6.imp_native as imp_native, $6.imp_inters as imp_inters, $6.imp_open as imp_open, $6.imp_reward as imp_reward, $6.imp_banner as imp_banner, $7.native_clicks as native_clicks, $8.paywall_users as paywall_users, $10.paywall_buyers as paywall_buyers, $11.paywall_new_users as paywall_new_users from STEP 0`,
    ]
    // Each app's stages on their own, merged per app_id: XRemote also sends XCast's cast_started, mirror_start_result,
    // remote_key_pressed and XCast sends XRemote's remote_tv_connected, so one shared event list would count another
    // app's features. App i's counts come back as home_<i> and feature_<i>, in its own row only (toRaw).
    case 'feature': {
      const s = [
        `select app_id, user_pseudo_id from ${DS} where app_id in (${A}) regex_off and event_name in ('first_open') regex_off ${t(...W.activity)}`,
        `select app_id as app_id, count_distinct(user_pseudo_id) as new_users from ${DS} where app_id in (${A}) regex_off and event_name in ('first_open') regex_off ${t(...W.activity)}`,
      ]
      const cols: string[] = [], add = (x: string) => s.push(x) - 1
      featured(apps).forEach((a, i) => {
        const where = (ev: string[], among: number) => `from ${DS} where app_id in (${list([a.pkg])}) regex_off and event_name in (${list(ev)}) regex_off and include $${among}.user_pseudo_id ${t(...W.activity)}`
        let among = 0 // the users a feature user must be one of: new users, or new users who reached Home
        if (a.kpiHomeEvent) {
          among = add(`select app_id, user_pseudo_id ${where([a.kpiHomeEvent], 0)}`)
          cols.push(`$${add(`select app_id as app_id, count_distinct(user_pseudo_id) as home_users ${where([a.kpiHomeEvent], 0)}`)}.home_users as home_${i}`)
        }
        cols.push(`$${add(`select app_id as app_id, count_distinct(user_pseudo_id) as feature_users ${where(events(a), among)}`)}.feature_users as feature_${i}`)
      })
      return [...s, `select $1.app_id as app_id, sum($1.new_users) as new_users desc, ${cols.join(', ')} from STEP 1`]
    }
    case 'retention': return [
      `select app_id as app_id, count_distinct(user_pseudo_id) as cohort_users from ${DS} where app_id in (${A}) regex_off and event_name in ('first_open') regex_off ${t(...W.retention)}`,
      `select app_id as app_id, user_pseudo_id as user_pseudo_id from ${DS} where app_id in (${A}) regex_off and event_name in ('first_open') regex_off ${t(...W.retention)}`,
      `select app_id as app_id, count_distinct(user_pseudo_id) as d1 from ${DS} where app_id in (${A}) regex_off and event_name in ('session_start', 'app_foreground') regex_off and retention_day in (1) and include $1.user_pseudo_id ${u(W.retention[0], 0)}`,
      `select $0.app_id as app_id, sum($0.cohort_users) as cohort_users desc, sum($2.d1) as d1_users from STEP 0`,
    ]
    case 'paid': return [
      `select app_id as app_id, count_distinct(user_pseudo_id) as cohort_users from ${DS} where app_id in (${A}) regex_off and event_name in ('first_open') regex_off ${t(...W.paid)}`,
      `select app_id as app_id, user_pseudo_id as user_pseudo_id from ${DS} where app_id in (${A}) regex_off and event_name in ('first_open') regex_off ${t(...W.paid)}`,
      `select app_id as app_id, count_distinct(user_pseudo_id) as paid from ${DS} where app_id in (${A}) regex_off and event_name in ('iap_purchase_success', 'iap_sub_new_success', 'iap_product_new_success') regex_off and retention_day between (0, 6) and include $1.user_pseudo_id ${u(W.paid[0], 0)}`,
      `select $0.app_id as app_id, sum($0.cohort_users) as cohort_users desc, sum($2.paid) as paid_users from STEP 0`,
    ]
    case 'revenue': return [
      `select app_id as app_id, sum(revenue) as ad_rev from ${DS} where app_id in (${A}) regex_off and event_name in ('ad_revenue') regex_off ${t(...W.revenue)}`,
      `select app_id as app_id, sum(revenue_usd) as gross from ${DS} where app_id in (${A}) regex_off and event_name in ('iap_sub_new_success', 'iap_product_new_success', 'iap_renew_success') regex_off ${t(...W.revenue)}`,
      `select app_id as app_id, sum(revenue_usd) as refund from ${DS} where app_id in (${A}) regex_off and event_name in ('iap_sub_refund_success', 'iap_product_refund_success') regex_off ${t(...W.revenue)}`,
      `select app_id as app_id, count() as subc from ${DS} where app_id in (${A}) regex_off and event_name in ('iap_sub_new_success') regex_off ${t(...W.revenue)}`,
      `select app_id as app_id, count() as prodc from ${DS} where app_id in (${A}) regex_off and event_name in ('iap_product_new_success') regex_off ${t(...W.revenue)}`,
      `select $0.app_id as app_id, sum($0.ad_rev) as ad_revenue_usd, sum($1.gross) as iap_gross_usd, sum($2.refund) as iap_refund_usd, sum($3.subc) as sub_new_count, sum($4.prodc) as product_new_count from STEP 0`,
    ]
  }
}

/** An app's main-feature events; the apps with any, in the order their columns are numbered. */
const events = (a: App) => [a.kpiFeatureEvent ?? []].flat()
const featured = (apps: App[]) => apps.filter(a => events(a).length)

/** The run's queries, in PARTS order; feature only when some app has its event. A window's end is written as the last
 *  second of its last day, as Theo dõi writes it (the window loses at most that second). The engine reports an absolute
 *  `to` one day later than sent, so a window goes out with `to` a day early and is checked against its real bound.
 *  Except the follow-up stage of retention and paid: in K0 (3 probes, 19/11) every other stage came back moved a day,
 *  that one twice not. So it goes out with its real bound (through yesterday) and either form is taken: moved, it also
 *  reads today's few hours, which only adds day-1 returns and first-week purchases of the last cohort day's users west
 *  of UTC (their device day runs into today). The cohort stages, which define who is counted, stay exact. */
export function queries(apps: App[], today: string, dataset = DATASET): (Query & { part: Part })[] {
  const day = (n: number) => addDays(today, -n)
  const win = (shift: number) => (a: number, b: number) => `time from '${day(a)} 00:00:00' to '${day(b + 1 - shift)} 23:59:59'`
  const sent = win(-1), real = win(0), moved = win(1)
  return PARTS.filter(p => p !== 'feature' || featured(apps).length).map(part => ({
    part, cols: COLS[part],
    eql: stages(part, dataset, apps, sent, real).join(' | '),
    ran: [...new Set([stages(part, dataset, apps, real, moved).join(' | '), stages(part, dataset, apps, real, real).join(' | ')])],
  }))
}

// feature: new users (who reached Home, when the app has kpiHomeEvent) with a main-feature event. home: new users who
// reached Home, only for an app with kpiHomeEvent; without it Use Feature divides by activity's new_users.
export type Raw = Partial<Record<Exclude<Part, 'feature'>, Row>> & { feature?: number | null; home?: number }

/** Result rows → one record per app key. Feature: the app's own home_<i> and feature_<i> (a column the engine dropped,
 *  being empty for every app, is 0); no row for the app (no new user) = no number. */
export function toRaw(apps: App[], results: { part: Part; rows: Row[] }[]): Record<string, Raw> {
  const out: Record<string, Raw> = Object.fromEntries(apps.map(a => [a.key, {}]))
  const fa = featured(apps)
  for (const { part, rows } of results) for (const a of apps) {
    const mine = rows.find(r => r.app_id === a.pkg), i = fa.indexOf(a)
    if (part !== 'feature') { if (mine) out[a.key][part] = mine }
    else if (mine && i >= 0) {
      out[a.key].feature = Number(mine[`feature_${i}`] ?? 0)
      if (a.kpiHomeEvent) out[a.key].home = Number(mine[`home_${i}`] ?? 0)
    }
  }
  return out
}
