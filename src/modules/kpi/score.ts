// Targets, weights, caps and scoring rule of the company KPI scorecard, as on its page on 2026-11-25 (from the company sheet
// "[Falcon App] Bộ chỉ số đánh giá chất lượng sản phẩm"; plan §17a, §17i). The sheet changes → change SCALES and SCALES_AS_OF.
// Rule: a metric's points = weight × 100 ÷ the scale's total weight × attainment; attainment = actual ÷ target (ANR,
// Crash: target ÷ actual), capped at the sheet's Max column: 100% for the 4 quality metrics, paywall reach, full-screen
// ads, Subscription share and the IAP scale's IMPDAU; 130% for the other money metrics (the sheet leaves Trial-to-Paid and
// the renewals blank: 130%). A missing number scores 0. A metric whose own denominator is too small to judge sits out, and
// the scale's other metrics share its points (thin()).
import type { KpiType } from '../../config.ts'
import type { Raw } from './queries.ts'

export const SCALES_AS_OF = '25/11/2026'
export const TYPES: KpiType[] = ['IAA', 'Hybrid', 'IAP']

export type Key = 'anr' | 'crash' | 'rating' | 'feature_use' | 'impdau' | 'impdau_np' | 'fs_share_r' | 'native_ctr'
  | 'd1' | 'paywall_show' | 'paywall_cvr' | 'paid_d7' | 'iap_share' | 'sub_share' | 'trial_paid' | 'renew_12' | 'renew_23'
// higher is better, lower is better (target ÷ actual), or a band (IAA full-screen ads share, 30–40%); cap: the most
// attainment counts (1 = 100%)
type Spec = ({ target: number; dir: 'higher' | 'lower' } | { target: [number, number]; dir: 'range' }) & { weight: number; cap: number }
const hi = (target: number, weight: number, cap = 1.3): Spec => ({ target, dir: 'higher', weight, cap })
const lo = (target: number, weight: number): Spec => ({ target, dir: 'lower', weight, cap: 1 })

export const SCALES: Record<KpiType, Partial<Record<Key, Spec>>> = {
  IAA: {
    anr: lo(0.003, 1), crash: lo(0.002, 1), rating: hi(4.2, 1, 1), feature_use: hi(0.5, 1, 1),
    impdau: hi(12, 2), fs_share_r: { target: [0.3, 0.4], dir: 'range', weight: 1, cap: 1 }, native_ctr: hi(0.15, 1), d1: hi(0.08, 2),
    paywall_show: hi(0.35, 1, 1), paid_d7: hi(0.0005, 1), iap_share: hi(0.05, 1),
  },
  Hybrid: {
    anr: lo(0.003, 1), crash: lo(0.002, 1), rating: hi(4.5, 1, 1), feature_use: hi(0.85, 1, 1),
    impdau: hi(8, 2), fs_share_r: hi(0.3, 1, 1), d1: hi(0.12, 2), paywall_show: hi(0.6, 1, 1), paid_d7: hi(0.005, 2), iap_share: hi(0.2, 2),
  },
  IAP: {
    anr: lo(0.003, 1), crash: lo(0.002, 1), rating: hi(4.5, 1, 1), feature_use: hi(0.8, 1, 1),
    paywall_show: hi(0.85, 1, 1), paywall_cvr: hi(0.08, 2), sub_share: hi(0.6, 1, 1),
    trial_paid: hi(0.5, 2), renew_12: hi(0.5, 1), renew_23: hi(0.6, 1), impdau_np: hi(5, 1, 1),
  },
}

export type Group = 'quality' | 'ads' | 'retention' | 'iap'
export type Unit = 'pct' | 'x' | 'star'
// src: where the number comes from, for the page (vitals, rating, feature, manual, or a Databuckets query)
export const METRICS: { key: Key; group: Group; name: string; desc: string; unit: Unit; src: 'vitals' | 'rating' | 'feature' | 'manual' | 'activity' | 'retention' | 'paid' | 'revenue' }[] = [
  { key: 'anr', group: 'quality', name: 'ANR', desc: 'User gặp lỗi ứng dụng không phản hồi', unit: 'pct', src: 'vitals' },
  { key: 'crash', group: 'quality', name: 'Crash', desc: 'User bị văng app', unit: 'pct', src: 'vitals' },
  { key: 'rating', group: 'quality', name: 'Rating', desc: 'Điểm đánh giá trên Google Play', unit: 'star', src: 'rating' },
  { key: 'feature_use', group: 'quality', name: 'Use Feature/Home', desc: 'User mới vào Home có dùng tính năng chính', unit: 'pct', src: 'feature' },
  { key: 'impdau', group: 'ads', name: 'IMPDAU', desc: 'Lượt hiện quảng cáo trên mỗi user active mỗi ngày', unit: 'x', src: 'activity' },
  { key: 'impdau_np', group: 'ads', name: 'IMPDAU user chưa trả tiền', desc: 'Như IMPDAU; trang công ty chưa tách user đã trả tiền', unit: 'x', src: 'activity' },
  { key: 'fs_share_r', group: 'ads', name: 'Ads toàn màn hình', desc: 'Inter, app open và reward trên tổng lượt hiện', unit: 'pct', src: 'activity' },
  { key: 'native_ctr', group: 'ads', name: 'Native CTR', desc: 'Lượt bấm trên lượt hiện của quảng cáo native', unit: 'pct', src: 'activity' },
  { key: 'd1', group: 'retention', name: 'Retention D1', desc: 'User mới quay lại vào ngày hôm sau', unit: 'pct', src: 'retention' },
  { key: 'paywall_show', group: 'iap', name: 'Tỷ lệ thấy paywall', desc: 'User mới đã thấy màn hình mua gói', unit: 'pct', src: 'activity' },
  { key: 'paywall_cvr', group: 'iap', name: 'Paywall conversion', desc: 'Trong số user thấy paywall, bao nhiêu mua', unit: 'pct', src: 'activity' },
  { key: 'paid_d7', group: 'iap', name: 'Paid User D7', desc: 'User mới mua trong 7 ngày đầu', unit: 'pct', src: 'paid' },
  { key: 'iap_share', group: 'iap', name: 'Tỷ trọng doanh thu IAP', desc: 'Doanh thu bán gói trên tổng doanh thu, 30 ngày', unit: 'pct', src: 'revenue' },
  { key: 'sub_share', group: 'iap', name: 'Subscription share', desc: 'Gói đăng ký trên mọi giao dịch mới, 30 ngày', unit: 'pct', src: 'revenue' },
  { key: 'trial_paid', group: 'iap', name: 'Trial-to-Paid', desc: 'Dùng thử chuyển sang trả tiền', unit: 'pct', src: 'manual' },
  { key: 'renew_12', group: 'iap', name: 'Gia hạn tuần 1 → 2', desc: 'Gói tuần gia hạn sang tuần thứ 2', unit: 'pct', src: 'manual' },
  { key: 'renew_23', group: 'iap', name: 'Gia hạn tuần 2 → 3', desc: 'Gói tuần gia hạn sang tuần thứ 3', unit: 'pct', src: 'manual' },
]

/** Play Console's user-perceived crash and ANR rates of the app, as fractions (owner 20/11: the console's, not Crashlytics). */
export type Vitals = { crash: number | null; anr: number | null }
export type Values = Record<Key, number | null>

const num = (x: unknown) => x == null || x === '' || !Number.isFinite(Number(x)) ? null : Number(x)
const div = (a: number | null, b: number | null) => a == null || b == null || !(b > 0) ? null : a / b

/** The metrics of one app. A query row that exists but lacks a field counts that field as 0 (the engine leaves out
 *  empty sums); no row at all = no number. */
export function values(raw: Raw, vitals: Vitals | null | undefined, rating: number | null | undefined, admobCtr?: number | null): Values {
  const g = (row: Raw[keyof Raw] | undefined, f: string) => row && typeof row === 'object' ? (num(row[f]) ?? 0) : null
  const { activity: act, retention: ret, paid, revenue: rev } = raw
  const imp = g(act, 'imp_total'), ad = g(rev, 'ad_revenue_usd')
  // net of refunds; the hub's query returns gross and refund (queries.ts), the page's rows carry the net too
  const iap = rev ? num(rev.iap_revenue_usd) ?? g(rev, 'iap_gross_usd')! - g(rev, 'iap_refund_usd')! : null
  const sub = g(rev, 'sub_new_count'), prod = g(rev, 'product_new_count')
  const sum = (...xs: (number | null)[]) => xs.some(x => x == null) ? null : xs.reduce((s, x) => s! + x!, 0)
  return {
    anr: vitals?.anr ?? null,
    crash: vitals?.crash ?? null,
    rating: rating ?? null,
    // ÷ new users who reached Home (owner 19/11, plan §17f); an app with no Home event: ÷ every new user, as the page
    feature_use: raw.feature == null ? null : div(raw.feature, raw.home ?? g(act, 'new_users')),
    impdau: div(imp, g(act, 'dau_sum')),
    impdau_np: div(imp, g(act, 'dau_sum')),
    fs_share_r: div(sum(g(act, 'imp_inters'), g(act, 'imp_open'), g(act, 'imp_reward')), imp),
    // AdMob's own count when the consoles module read it (plan §17g): Idol's log_config keeps ads_click of users outside
    // Tier1 out of Databuckets while ad_revenue goes in, so Databuckets' clicks ÷ impressions mixes two populations
    native_ctr: admobCtr ?? div(g(act, 'native_clicks'), g(act, 'imp_native')),
    d1: div(g(ret, 'd1_users'), g(ret, 'cohort_users')),
    // new users who saw it ÷ new users (owner 20/11; the page: every user who saw it ÷ active users). A run before 20/11
    // has no paywall_new_users: no number rather than 0%
    paywall_show: act && act.paywall_new_users === undefined ? null : div(g(act, 'paywall_new_users'), g(act, 'new_users')),
    paywall_cvr: div(g(act, 'paywall_buyers'), g(act, 'paywall_users')),
    paid_d7: div(g(paid, 'paid_users'), g(paid, 'cohort_users')),
    iap_share: div(iap, sum(iap, ad)),
    sub_share: div(sub, sum(sub, prod)),
    // hand-typed on the company page; the hub has no form for them (plan §17c: no app here has IAP as main scale)
    trial_paid: null, renew_12: null, renew_23: null,
  }
}

/** Sample rule of the page (25/11): a rate means something only over enough people, 1.000 users (100 orders for
 *  Subscription share). Each metric's own denominator, as people: user active for the ads metrics (as the page), new users
 *  for paywall reach (the hub's denominator, owner 20/11), the Home users or new users Use Feature divides by. */
export const MIN_USERS = 1000, MIN_ORDERS = 100
export type Thin = Map<Key, { n: number; unit: string; min: number }>

/** The metrics too thin to judge: they sit out of every scale. No row = not thin; the metric has no number instead. */
export function thin(raw: Raw): Thin {
  const g = (row: Raw[keyof Raw] | undefined, f: string) => row && typeof row === 'object' ? (num(row[f]) ?? 0) : null
  const { activity: act, retention: ret, paid, revenue: rev } = raw, out: Thin = new Map()
  const check = (keys: Key[], n: number | null, unit: string, min = MIN_USERS) => { if (n != null && n < min) for (const k of keys) out.set(k, { n, unit, min }) }
  check(['impdau', 'impdau_np', 'fs_share_r', 'native_ctr'], g(act, 'active_users'), 'user active')
  check(['paywall_show'], g(act, 'new_users'), 'user mới')
  check(['paywall_cvr'], g(act, 'paywall_users'), 'user thấy paywall')
  check(['d1'], g(ret, 'cohort_users'), 'user cài')
  check(['paid_d7'], g(paid, 'cohort_users'), 'user cài')
  if (raw.feature != null) check(['feature_use'], raw.home ?? g(act, 'new_users'), raw.home != null ? 'user vào Home' : 'user mới')
  check(['sub_share'], rev ? g(rev, 'sub_new_count')! + g(rev, 'product_new_count')! : null, 'giao dịch mới', MIN_ORDERS)
  return out
}

// raw: attainment before the cap (the page shows both); off: sat out for a thin sample (no points, max 0)
export type Score = { spec: Spec; max: number; ratio: number | null; raw: number | null; off: boolean; points: number }
type Off = { has(k: Key): boolean }
const NONE: Off = new Set<Key>()

/** One metric on one scale, or null when the scale does not use it. `off`: the app's thin metrics, whose weight the
 *  scale's others share. */
export function score(tpl: KpiType, key: Key, v: number | null, off: Off = NONE): Score | null {
  const spec = SCALES[tpl][key]
  if (!spec) return null
  const total = (Object.entries(SCALES[tpl]) as [Key, Spec][]).reduce((s, [k, x]) => s + (off.has(k) ? 0 : x.weight), 0) || 1
  const out = off.has(key), max = out ? 0 : spec.weight * 100 / total
  let raw: number | null = null
  if (!out && v != null && Number.isFinite(v)) {
    if (spec.dir === 'range') raw = v < spec.target[0] ? v / spec.target[0] : v > spec.target[1] ? spec.target[1] / v : 1
    else if (spec.dir === 'lower') raw = v <= 0 ? 1 : spec.target / v
    else raw = v / spec.target
  }
  const ratio = raw == null ? null : Math.min(raw, spec.cap)
  return { spec, max, ratio, raw, off: out, points: ratio == null ? 0 : ratio * max }
}

export type Total = { total: number; missing: Key[]; off: Key[]; lost: [Key, number][] }

/** Each scale's total, its metrics with no number, those sat out, and the points lost against just meeting each target,
 *  worst first. */
export function totals(vals: Values, off: Off = NONE): Record<KpiType, Total> {
  return Object.fromEntries(TYPES.map(tpl => {
    let total = 0
    const missing: Key[] = [], outs: Key[] = [], lost: [Key, number][] = []
    for (const key of Object.keys(SCALES[tpl]) as Key[]) {
      const s = score(tpl, key, vals[key], off)!
      total += s.points
      if (s.off) outs.push(key)
      else if (s.ratio == null) missing.push(key)
      const gap = s.max - Math.min(s.points, s.max)
      if (gap > 0.05) lost.push([key, gap])
    }
    return [tpl, { total, missing, off: outs, lost: lost.sort((a, b) => b[1] - a[1]) }]
  })) as Record<KpiType, Total>
}

/** Colour of a total (the page's: from 100 good, 70–99 near, below 70 short) and of one metric's attainment. */
export const toneTotal = (t: number) => t >= 100 ? 'ok' : t >= 70 ? 'warn' : 'bad'
export const toneRatio = (r: number | null) => r == null ? 'mute' : r >= 1 ? 'ok' : r >= 0.7 ? 'warn' : 'bad'
