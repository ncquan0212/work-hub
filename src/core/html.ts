// Rendering helpers shared by every module. Everything that comes from a source (transcript prompts,
// crash titles, mail subjects, RC keys) is untrusted text: pass it through esc() before it reaches HTML.
import type { Tone } from './types.ts'

export const TZ = 'Asia/Ho_Chi_Minh'

export const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

export function ago(t: number | null | undefined, now: number) {
  if (!t) return 'chưa có'
  const m = Math.round((now - t) / 60_000)
  if (m < 1) return 'vừa xong'
  if (m < 60) return `${m} phút trước`
  if (m < 48 * 60) return `${Math.round(m / 60)} giờ trước`
  return `${Math.round(m / 1440)} ngày trước`
}
export function until(t: number, now: number) {
  const m = Math.round((t - now) / 60_000)
  if (m < 1) return 'sắp chạy'
  if (m < 60) return `${m} phút nữa`
  if (m < 48 * 60) return `${Math.round(m / 60)} giờ nữa`
  return `${Math.round(m / 1440)} ngày nữa`
}
// "07:16 01/12": built from the parts, because the vi-VN locale itself writes "07:16 01-12" (a different date style from every other page)
const CLOCK = new Intl.DateTimeFormat('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', hourCycle: 'h23' })
export const clock = (t: number) => { const p = Object.fromEntries(CLOCK.formatToParts(t).map(x => [x.type, x.value])); return `${p.hour}:${p.minute} ${p.day}/${p.month}` }
/** Grouped integer; null/undefined render as "chưa có" (older snapshots may lack a field; Hallmark gate 19: no dash as a placeholder). */
export const num = (x: unknown, digits = 0) =>
  x == null || Number.isNaN(Number(x)) ? 'chưa có' : Number(x).toLocaleString('vi-VN', { maximumFractionDigits: digits, minimumFractionDigits: digits })
export const pct = (x: number | null | undefined, digits = 1) => x == null ? 'chưa có' : `${(x * 100).toFixed(digits)}%`
/** US dollars in the hub's own number style with the unit AFTER the figure: "2.190 US$", "0,0522 US$". A "$" in front
 *  of a vi-VN figure reads "$2.190" as two dollars and some cents (owner 01/12). */
export const usd = (x: unknown, digits = 0) => x == null || Number.isNaN(Number(x)) ? 'chưa có' : `${num(x, digits)} US$`
/** "2026-11-30" → "30/11": the one day format of the hub (not the ISO form). */
export const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`
export const cut = (s: unknown, n: number) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t }
/** A status chip: tone colour plus a word, in sentence case on every page. */
export const pill = (tone: Tone, text: string) =>
  `<span class="pill ${tone}">${esc(text === 'ok' ? 'OK' : text.charAt(0).toLocaleUpperCase('vi') + text.slice(1))}</span>`
/** A link only for http(s) URLs from a source; anything else renders as plain text. */
export const link = (href: unknown, text: string) =>
  /^https:\/\//.test(String(href ?? '')) ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>` : esc(text)

export type PanelOpts = {
  span?: 2 | 3 | 'all' // columns on the board: 2 or 3 where the board has them, 'all' = the full row
  act?: string        // trusted HTML at the right of the heading (a link to the detail page)
  cls?: string        // extra class names, for the module's own CSS
  zone?: 'rail'       // the narrow second stack beside the board (see rail())
}
/** Marks a block as belonging to the rail: board() lifts it out of the main grid into a stack of its own. Never put
 *  untrusted text between the markers: the markers are plain comments, and source text is always escaped. */
export const rail = (html: string) => html ? `<!--rail-->${html}<!--/rail-->` : ''
/** A panel on the board: heading, optional note beside it, body. */
export const section = (title: string, body: string, note = '', id = '', o: PanelOpts = {}) => {
  const cls = ['panel', o.span ? `span-${o.span}` : '', o.cls ?? ''].filter(Boolean).join(' ')
  const html = `<section class="${esc(cls)}"${id ? ` id="${esc(id)}"` : ''}><header class="panel-head"><h2>${esc(title)}</h2>${note ? `<p class="note">${esc(note)}</p>` : ''}${o.act ? `<span class="act">${o.act}</span>` : ''}</header>${body}</section>`
  return o.zone === 'rail' ? rail(html) : html
}

/** The board: panels flow into 1 / 2 / 3 / 4 columns by width. With rail() blocks it becomes two stacks, the main grid and
 *  the rail, each its own column, so a tall panel in one never stretches a row of the other (the old single grid left dead
 *  space under every short panel). `sticky`: the rail stays in view while the main stack scrolls (Hôm nay). */
export const board = (inner: string, o: { sticky?: boolean } = {}) => {
  const side: string[] = []
  const main = inner.replace(/<!--rail-->([\s\S]*?)<!--\/rail-->/g, (_, h: string) => { side.push(h); return '' })
  return side.length
    ? `<div class="split"><div class="board">${main}</div><div class="rail${o.sticky ? ' is-sticky' : ''}">${side.join('')}</div></div>`
    : `<div class="board">${main}</div>`
}
/** A heading row across the whole board, between groups of panels. */
export const boardHead = (title: string, note = '', act = '') => `<div class="board-head"><h2>${esc(title)}</h2>${note ? `<p>${esc(note)}</p>` : ''}${act ? `<span class="act">${act}</span>` : ''}</div>`

/** ▲/▼ and the percentage; tone by whether up is good. Empty for a missing or non-finite value. */
export function delta(x: number | null | undefined, upIsGood = true, label = '') {
  if (x == null || !Number.isFinite(x)) return ''
  const tone = Math.abs(x) < 0.02 ? 'muted' : (x > 0) === upIsGood ? 'ok-t' : 'bad-t'
  return `<span class="delta ${tone}">${x > 0 ? '▲' : x < 0 ? '▼' : ''}${esc(Math.abs(x * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1, minimumFractionDigits: 1 }))}%</span>${label ? ` <span class="muted">${esc(label)}</span>` : ''}`
}

/** A muted line for a source this copy has not set up (NotConfigured). */
export const unsetNote = (msg: string) => `<p class="sub muted">Chưa cấu hình: ${esc(cut(msg, 200))}</p>`

/** Error line for a failed source; keeps the old numbers visible below it. */
export const stale = (s: { ok: boolean; error?: string; unset?: string; dataAt?: number } | undefined, now: number) =>
  s?.unset ? unsetNote(s.unset) : s && !s.ok ?`<div class="sub warn-t">Lỗi lần chạy cuối: ${esc(cut(brief(s.error), 160))}${s.dataAt ? `, số từ ${esc(ago(s.dataAt, now))}` : ''}</div>` : ''

/** A collector error for the page: without the raw agent reply some errors carry (the Ops health table keeps it all). */
export const brief = (e: unknown) => String(e ?? '').split('. Agent trả lời')[0]

// what a raw English error means for the owner, first match wins; anything else is shown cut, as it came. Patterns need the
// words of an HTTP error ("HTTP 503", "429", "unauthorized"), not a bare number or "login": "512 MB" is not a server error, and
// a message already in Vietnamese ("hỏng: chạy lại npx firebase-tools login") says more than any of these (review 01/12)
const ERR_VI: [RegExp, string][] = [
  [/aborted due to timeout|timed? ?out|ETIMEDOUT|AbortError/i, 'quá thời gian chờ'],
  [/\b429\b|RESOURCE_EXHAUSTED|rate limit|quota/i, 'bị giới hạn lượt gọi (429)'],
  [/\b(?:HTTP|status|code)\s*40[13]\b|unauthori[sz]ed|forbidden|permission denied|not (?:signed|logged) in|login required/i, 'không có quyền hoặc hết đăng nhập'],
  [/ENOTFOUND|ECONNREFUSED|ECONNRESET|fetch failed|network/i, 'không kết nối được'],
  [/\b(?:HTTP|status|code)\s*5\d\d\b|\b5\d\d (?:internal|bad|service)|internal server error|bad gateway|service unavailable/i, 'nguồn báo lỗi phía họ (5xx)'],
]
const VIETNAMESE = /[ạảãàáâậầấẩẫăắằặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i
/** A collector error for a one-line alert or a notification: "Source: raw english" pieces (joined by " · " or "; ") become "Source: lý do tiếng Việt",
 *  comma-separated; a piece it does not know, or one already in Vietnamese, stays as it came, cut. The Ops health table keeps the full raw text. */
export function plainError(e: unknown, max = 70) {
  return brief(e).split(/ · |; /).map(part => {
    const i = part.indexOf(': '), head = i > 0 && i < 40 ? part.slice(0, i) : '', rest = head ? part.slice(i + 2) : part
    const msg = VIETNAMESE.test(rest) ? cut(rest, max) : ERR_VI.find(([re]) => re.test(rest))?.[1] ?? cut(rest, max)
    return head ? `${head}: ${msg}` : msg
  }).join(', ')
}

export const empty = (text: string) => `<p class="empty">${esc(text)}</p>`
