// F1 · User feedback mail in the publisher mailbox (the `publisher` Chrome profile), through the browser bridge:
// Gmail's Atom feed with the profile's own login (no OAuth app: owner rule R1). The feed lists UNREAD
// inbox mail only, newest 20. Each app's in-app feedback uses a fixed subject (from the app code; config
// feedbackSubject), which assigns a mail to an app.
import { APPS, COMPANY_DOMAINS, PROFILE_LABELS } from '../config.ts'
import { ago, clock, cut, empty, esc, link, num, pill, section, stale } from '../core/html.ts'
import { NotConfigured, type Alert, type Module } from '../core/types.ts'
import { bridgeFetch, initBridge, loggedOut } from '../lib/bridge.ts'

const FEED = 'https://mail.google.com/mail/u/0/feed/atom'

export const APP_SUBJECTS: [string, RegExp][] = APPS.filter(a => a.feedbackSubject).map(a => [a.name, new RegExp(a.feedbackSubject!, 'i')])
const BOX = PROFILE_LABELS.publisher ?? 'Chrome profile của hộp thư publisher'
const NOT_USERS = new RegExp(`(@|\\.)(${['google.com', 'googlemail.com', ...COMPANY_DOMAINS].map(d => RegExp.escape(d)).join('|')})$|no-?reply|donotreply|mailer-daemon`, 'i')
// rough topic tags from keywords (Vietnamese and English), to spot repeats at a glance
const TOPICS: [string, RegExp][] = [
  ['crash', /crash|văng|thoát|force close|không mở|đơ|lag|freeze/i],
  ['ads', /\bads?\b|quảng cáo|advert/i],
  ['kết nối', /connect|kết nối|pair|wifi|không tìm thấy|cast|mirror/i],
  // cancel also covers cancelar/cancelation; a user asking to cancel or to be refunded is the mail to answer first
  ['thanh toán', /pay|subscription|subscribe|refund|charge|premium|mua|hoàn tiền|trừ tiền|cancel|huỷ|hủy|annuler/i],
]

// Source may be two words ("Chinese Simplified"): when a Target: follows, everything up to it is the source; a snippet cut before Target: has only the first word to go on
const TAIL = /Request#(\w*)(?:\s+Version:\s*(\S+))?(?:\s+Source:\s*(?:(.{1,40}?)(?=\s+Target:)|(\S+(?: \([^)]*\))?)))?(?:\s+Target:\s*(\S+(?: \([^)]*\))?))?/
// the snippet is cut anywhere: what is left of a label ("Tar", "Versi") is not the user's word
const LABELS = ['Version:', 'Source:', 'Target:']
const cutLabel = (w: string) => w.length >= 3 && LABELS.some(l => l.startsWith(w))
/** What the user wrote, apart from the feedback form's scaffolding. The form opens with a template paragraph ("Descreva aqui
 *  seu problema ou sugestão: …", in the user's language) and ends "Request#<code> Version:… Source:… Target:…". Gmail's Atom
 *  snippet is only ~150-350 chars, so the template ate the line clamp and the tail buried the words. With a Request# the
 *  paragraph up to its first colon is the template (a human's own mail has none, so it is left whole); the tail becomes chips.
 *  Some languages localise the tail's labels: those mails keep their text as it is. */
export function splitSummary(summary: string): { text: string; tags: string[] } {
  const m = TAIL.exec(summary)
  if (!m) return { text: summary.trim(), tags: [] }
  const [, code, version, fromMany, fromOne, to] = m, from = fromMany ?? fromOne
  let text = `${summary.slice(0, m.index).replace(/^[^:：]*[:：]\s*/, '')} ${summary.slice(m.index + m[0].length)}`.replace(/\s+/g, ' ').trim()
  const last = text.split(' ').at(-1) ?? ''
  if (cutLabel(last)) text = text.slice(0, text.length - last.length).trim()
  const pair = from && to && from !== to ? `${from} → ${to}` : from || to
  return { text, tags: [version && `v${version}`, pair, code && `#${code.slice(0, 8)}`].filter((t): t is string => !!t) }
}

/** The app name in the subject of a mail no configured app claims: "Feedback XTranslate" → XTranslate, "Castix: TV Cast &
 *  Remote Support: TV connection" → Castix, "Clean X" → Clean X. null when the subject has none. */
export const otherApp = (subject: string) =>
  subject.replace(/^((re|fwd?):\s*)+/i, '').replace(/^(user\s+)?feedback\s*[:-]?\s*/i, '').split(/\s*[:|]\s*|\s+-\s+/)[0].trim().slice(0, 30) || null

export type Mail = { subject: string; summary: string; from: string; email: string; at: number; link: string; app: string | null; topics: string[] }
export type GmailData = { unread: number; mails: Mail[] }

const xml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&')
const tag = (s: string, t: string) => xml(s.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`))?.[1]?.trim() ?? '')

/** Gmail Atom feed → user-feedback mails (Google/AdMob/no-reply and our own domains left out). */
export function parseFeed(text: string): GmailData {
  if (!/<feed[\s>]/.test(text)) throw new Error('Gmail không trả feed (có thể chưa đăng nhập)')
  const mails: Mail[] = []
  for (const m of text.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1], subject = tag(e, 'title'), email = tag(e, 'email')
    if (NOT_USERS.test(email)) continue
    const summary = tag(e, 'summary')
    mails.push({
      subject, summary, from: tag(e, 'name'), email, at: Date.parse(tag(e, 'issued') || tag(e, 'modified')) || 0,
      link: xml(e.match(/<link[^>]*href="([^"]+)"/)?.[1] ?? ''),
      app: APP_SUBJECTS.find(([, re]) => re.test(subject))?.[0] ?? null,
      topics: TOPICS.filter(([, re]) => re.test(`${subject} ${splitSummary(summary).text}`)).map(([t]) => t),
    })
  }
  return { unread: Number(tag(text, 'fullcount')) || 0, mails }
}

export const gmail: Module<GmailData> = {
  id: 'gmail', title: 'Mail phản hồi của user', group: 'feedback', every: 30 * 60, timeout: 150,

  init: initBridge,

  async collect({ db, signal }) {
    if (!APPS.length) throw new NotConfigured('chưa có app trong data/config.json')
    if (!PROFILE_LABELS.publisher) throw new NotConfigured('chưa có Chrome profile cho hộp thư publisher (chromeProfiles.publisher trong data/config.json)')
    const r = await bridgeFetch(db, 'publisher', FEED, signal)
    if (loggedOut(r.finalUrl) || r.status === 401) throw new Error(`${BOX} chưa đăng nhập Gmail`)
    if (r.status !== 200) throw new Error(`Gmail HTTP ${r.status}`)
    return parseFeed(r.body)
  },

  // The mailbox as a ledger: a link row of the apps with their counts, then a list per app, a hairline between rows.
  // What the user wrote leads (the subject is the form's template and repeats the app); the subject is the link, small, under it.
  css: String.raw`
@media (min-width: 120rem) { .gmail-panel { grid-column: span 3 } }
.gmail-body { container: gmail / inline-size; display: grid; gap: var(--space-md); min-width: 0 }
.gmail-index { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 0 var(--space-lg) }
.gmail-index a, .gmail-index span { display: inline-flex; align-items: center; gap: var(--space-xs); min-height: 32px; font-size: var(--text-sm); font-weight: 500 }
.gmail-index b { font-weight: 400; color: var(--muted); font-variant-numeric: tabular-nums }
.gmail-index span { color: var(--muted) }
@media (pointer: coarse) { .gmail-index a, .gmail-index span { min-height: 44px } }
.gmail-group { display: grid; gap: var(--space-xs); min-width: 0; scroll-margin-top: calc(var(--bar-h) + var(--space-md)) }
.gmail-group h3 { display: flex; align-items: baseline; gap: var(--space-xs); padding-bottom: var(--space-xs); border-bottom: 1px solid var(--rule-2); font-size: var(--text-sm); color: var(--ink-2) }
.gmail-mails { list-style: none; margin: 0; padding: 0; display: grid }
.gmail-mails > li { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "from at" "what what"; gap: var(--space-3xs) var(--space-sm); padding: var(--space-sm) 0; border-top: 1px solid var(--rule); min-width: 0 }
.gmail-mails > li:first-child { border-top: 0 }
.gmail-from { grid-area: from; min-width: 0; font-size: var(--text-sm); overflow-wrap: anywhere }
.gmail-from b { font-weight: 500 }
.gmail-from .sub { margin: 0; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.gmail-at { grid-area: at; font-size: var(--text-sm); color: var(--muted); white-space: nowrap; font-variant-numeric: tabular-nums }
.gmail-what { grid-area: what; display: grid; gap: var(--space-3xs); min-width: 0 }
.gmail-snip { color: var(--ink); overflow-wrap: anywhere; text-align: left; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden }
.gmail-snip.none { color: var(--muted); font-size: var(--text-sm) }
.gmail-subj { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2xs) var(--space-xs); font-size: var(--text-sm); color: var(--muted); min-width: 0 }
.gmail-subj > a, .gmail-subj > span:first-child { min-width: 0; overflow-wrap: anywhere }
.gmail-subj > a { text-decoration: underline; text-decoration-color: var(--rule-2) }
@media (hover: hover) { .gmail-subj > a:hover { color: var(--ink); text-decoration-color: var(--accent) } }
@media (pointer: coarse) { .gmail-subj > a { display: inline-flex; align-items: center; min-height: 44px } }
.gmail-tags { display: flex; flex-wrap: wrap; gap: var(--space-2xs) }
@container gmail (min-width: 46rem) {
  .gmail-mails > li { grid-template-columns: minmax(0, 12rem) minmax(0, 1fr) auto; grid-template-areas: "from what at"; column-gap: var(--space-lg) }
}
`,

  panel(s, v) {
    const d = s?.data
    const o = { span: 2 as const, cls: 'gmail-panel' }
    if (!d) return section(this.title, `${stale(s, v.now)}${empty(`Chưa đọc được Gmail (cần extension trong ${BOX}).`)}`, '', 'gmail', o)
    // the same user's identical mail is one line with ×N (the count would be inflated otherwise)
    const dup = new Map<string, { m: Mail; n: number }>()
    for (const m of d.mails) { const k = `${m.email}\n${m.subject}\n${m.summary}`, e = dup.get(k); if (e) e.n++; else dup.set(k, { m, n: 1 }) }
    // the user's own words first, then mail with a topic chip; what the form wrote alone goes last (a stable sort keeps newest first)
    const rank = (r: { m: Mail; text: string }) => (r.text ? 2 : 0) + (r.m.topics.length ? 1 : 0)
    const rows = [...dup.values()].map(r => ({ ...r, ...splitSummary(r.m.summary) })).sort((a, b) => rank(b) - rank(a))
    // mail no configured app claims is split by the app named in its subject; a name seen once stays in "App khác"
    // (a free-text subject is not an app)
    const guess = (m: Mail) => m.app ? null : otherApp(m.subject)?.toLowerCase() ?? null
    const seen = new Map<string, number>()
    for (const m of d.mails) { const g = guess(m); if (g) seen.set(g, (seen.get(g) ?? 0) + 1) } // raw mails: two identical ones are still an app
    const key = (m: Mail) => { const g = guess(m); return m.app ?? (g && seen.get(g)! >= 2 ? g : null) }
    const names = new Map<string | null, string>(APP_SUBJECTS.map(([a]) => [a, a]))
    for (const r of rows) { const k = key(r.m); if (k && !names.has(k)) names.set(k, otherApp(r.m.subject)!) }
    names.set(null, 'App khác')
    const groups = [...names].map(([k, label], i) => ({ k, id: k === null ? 'gmail-khac' : `gmail-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `g${i}`}`, label, xs: rows.filter(r => key(r.m) === k) }))
      .filter(g => g.k !== null || g.xs.length) // no "App khác 0" chip
    const index = `<ul class="gmail-index" aria-label="Số mail theo app">${groups.map(g => `<li>${g.xs.length ? `<a href="#${g.id}">${esc(g.label)} <b>${g.xs.length}</b></a>` : `<span>${esc(g.label)} <b>0</b></span>`}</li>`).join('')}</ul>`
    // crash and payment mail is answered first: an amber chip says so; the other topics are plain words
    const topic = (t: string) => t === 'crash' || t === 'thanh toán' ? pill('warn', t) : `<span>${esc(t)}</span>`
    const mail = ({ m, n, text, tags }: (typeof rows)[number]) => `<li><div class="gmail-from"><b dir="auto">${esc(m.from || m.email)}</b><div class="sub">${esc(m.email)}</div></div>
      <time class="gmail-at" datetime="${esc(new Date(m.at).toISOString())}" title="${esc(clock(m.at))}">${esc(ago(m.at, v.now))}</time>
      <div class="gmail-what">${text ? `<p class="gmail-snip" dir="auto">${esc(cut(text, 300))}</p>` : '<p class="gmail-snip none">(không có chữ của user)</p>'}
      <div class="gmail-subj">${m.subject ? link(m.link, cut(m.subject, 90)) : link(m.link, '(không có tiêu đề)')}${n > 1 ? `<span>×${n}</span>` : ''}${m.topics.map(topic).join('')}</div>
      ${tags.length ? `<div class="gmail-tags">${tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}</div></li>`
    const list = groups.filter(g => g.xs.length).map(g => `<div class="gmail-group" id="${g.id}"><h3>${esc(g.label)} <span class="muted">${g.xs.length}</span></h3><ul class="gmail-mails">${g.xs.map(mail).join('')}</ul></div>`).join('')
    return section(this.title, `${stale(s, v.now)}<div class="gmail-body">${index}${list || empty('Không có mail phản hồi chưa đọc.')}</div>`,
      `${num(d.unread)} mail chưa đọc trong hộp thư của ${BOX}, feed chỉ lấy 20 mail mới nhất`, 'gmail', o)
  },

  alerts(s): Alert[] {
    // mail in "App khác" counts too: a user asking to cancel is not less urgent for writing under a subject no app claims
    const xs = (s?.data?.mails ?? []).filter(m => m.topics.some(t => t === 'crash' || t === 'thanh toán'))
    return xs.length ? [{ tone: 'warn', text: `${xs.length} mail phản hồi chưa đọc nói về crash/thanh toán`, href: '/feedback' }] : []
  },
}
