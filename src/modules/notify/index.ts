// Thông báo (architecture.md "Thông báo", owner 2026-11-09: N1, N2, Web Push). Anything records a notification with lib/notify.ts:
// the Develop runner, the scheduler ("Gấp" alerts, a collector failing twice in a row), modules. This module lists them
// (the bell in the top bar opens /ops/notify), keeps the devices that turned push on (notify_subs, one row per device)
// and delivers: every few seconds what is new goes to every device; 23:00 to 07:00 only "Gấp" is pushed, the rest
// stays in the list. Push needs push.js on the page and the hub's service worker (/sw.js, served by the core).
import { createECDH, createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { ago, board, clock, cut, ddmm, empty, esc, pill, section } from '../../core/html.ts'
import { log } from '../../core/log.ts'
import { plain } from '../../core/md.ts'
import type { Module, Req, Res, View } from '../../core/types.ts'
import { bell, dayBefore, getNote, hubPath, initNotify, listNotes, markRead, noteDay, putBack, quietHours, setPush, stuck, takeUnsent, unread, type NoteRow, type NoteTone } from '../../lib/notify.ts'
import { sendPush, vapidKeys, type Vapid } from '../../lib/webpush.ts'

const PAGE = '/ops/notify', EVERY_MS = 5_000
const MAX_AGE = 6 * 3_600_000 // recorded longer ago than this when the hub gets to it (it was down): listed, not pushed
const RETRIES = 3 // a push no device took, all failures transient: tried again 1, 2 then 4 min later
// the push services of Chrome (also on Samsung phones), Firefox, Edge and Safari. The hub POSTs to whatever endpoint a
// browser gives it, so only these: a new browser whose host is refused says so on the page, add the host here
const PUSH_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com', 'push.apple.com']

export type Device = { id: number; name: string; endpoint: string; p256dh: string; auth: string; created_at: number; ok_at: number | null; fails: number; error: string | null }

export function initDevices(db: DatabaseSync) {
  db.exec(`create table if not exists notify_subs (id integer primary key, name text not null unique, endpoint text not null unique,
    p256dh text not null, auth text not null, created_at integer not null, ok_at integer, fails integer not null default 0, error text)`)
}
export const devices = (db: DatabaseSync) => db.prepare('select * from notify_subs order by created_at').all() as Device[]

/** Why a subscription a browser posted is refused, or '' when it is fine. It is a trust boundary: the hub will POST to it. */
export function checkSub(endpoint: string, p256dh: string, auth: string) {
  let u: URL
  try { u = new URL(endpoint) } catch { return 'địa chỉ đẩy không hợp lệ.' }
  if (u.protocol !== 'https:' || endpoint.length > 1000 || u.username || u.port) return 'địa chỉ đẩy không hợp lệ.'
  if (!PUSH_HOSTS.some(h => u.hostname === h || u.hostname.endsWith(`.${h}`))) return `hub chưa nhận dịch vụ đẩy ${cut(u.hostname, 60)}.`
  const b64 = /^[A-Za-z0-9_-]+$/
  if (!b64.test(auth) || Buffer.from(auth, 'base64url').length !== 16) return 'khoá của trình duyệt không hợp lệ.'
  if (!b64.test(p256dh) || Buffer.from(p256dh, 'base64url').length !== 65) return 'khoá của trình duyệt không hợp lệ.'
  try { const e = createECDH('prime256v1'); e.generateKeys(); e.computeSecret(Buffer.from(p256dh, 'base64url')) } catch { return 'khoá của trình duyệt không hợp lệ.' }
  return ''
}

/** One row per device: the same device subscribing again (a new browser profile, permission reset) replaces its row. */
export function saveDevice(db: DatabaseSync, d: Pick<Device, 'name' | 'endpoint' | 'p256dh' | 'auth'>, now = Date.now()) {
  // the page posts the browser's subscription on every visit: the same one only refreshes its keys, the counts stay
  if (db.prepare('update notify_subs set p256dh = ?, auth = ? where name = ? and endpoint = ?').run(d.p256dh, d.auth, d.name, d.endpoint).changes) return
  db.prepare('delete from notify_subs where name = ? or endpoint = ?').run(d.name, d.endpoint)
  db.prepare('insert into notify_subs (name, endpoint, p256dh, auth, created_at) values (?, ?, ?, ?, ?)').run(d.name, d.endpoint, d.p256dh, d.auth, now)
}

/** Pushes to one device and records how it went: 'ok', 'retry' (network error, 429, 5xx: may work later) or 'fail'.
 *  404/410: the browser dropped the subscription, so the hub does too. */
export async function pushTo(db: DatabaseSync, d: Device, payload: unknown, v: Vapid, now = Date.now()): Promise<'ok' | 'retry' | 'fail'> {
  let status = 0, err = ''
  try { status = await sendPush(d, payload, v) } catch (e) { err = cut(String((e as { cause?: { code?: string } }).cause?.code ?? (e as Error).message), 120) }
  if (status >= 200 && status < 300) {
    db.prepare('update notify_subs set ok_at = ?, fails = 0, error = null where id = ?').run(now, d.id)
    return 'ok'
  }
  if (status === 404 || status === 410) {
    db.prepare('delete from notify_subs where id = ?').run(d.id)
    log('info', 'push device gone', { device: d.name, status })
    return 'fail'
  }
  db.prepare('update notify_subs set fails = fails + 1, error = ? where id = ?').run(err || `HTTP ${status}`, d.id)
  log('warn', 'push failed', { device: d.name, host: new URL(d.endpoint).host, status, err }) // the host only: an endpoint is a capability
  return !status || status === 429 || status >= 500 ? 'retry' : 'fail'
}

// a tap opens /ops/notify/go/<id>: marked read, then on to the page it is about. tag: one per page on the device
export { plain } // the tests (and anything that shows a notification) read it from here too
export const payload = (n: NoteRow) => ({ title: n.title, body: plain(n.body), url: `${PAGE}/go/${n.id}`, tag: n.url })

/** Gives a taken notification back for another try 60 s × 2^tries later: at most RETRIES times, never past MAX_AGE. */
function retry(db: DatabaseSync, n: NoteRow, now: number) {
  const at = now + 60_000 * 2 ** n.tries
  if (n.tries >= RETRIES || at - n.created_at > MAX_AGE) return false
  putBack(db, n.id, at)
  return true
}

/** One delivery pass: every notification not handled yet goes to every device, or is listed only (quiet hours, too old,
 *  no device, a newer one for the same page in this pass). */
export async function deliver(db: DatabaseSync, v: () => Vapid, now = Date.now()) {
  const vk = v() // before anything is taken: a key file that cannot be read leaves every notification waiting, not lost
  const go: NoteRow[] = []
  for (const n of takeUnsent(db, now)) {
    if (now - n.created_at > MAX_AGE) setPush(db, n.id, 'old')
    // "Gấp" rings in quiet hours only the night it is new: one still active is a new row after 00:00 (a new day)
    else if (quietHours(now) && (n.tone !== 'bad' || dayBefore(db, n.key, n.day))) setPush(db, n.id, 'quiet')
    else go.push(n)
  }
  // one ring per page: an approved turn ending right on its job's report pushes only the newer
  const newest = new Map(go.map(n => [n.url, n.id]))
  for (const n of go) {
    if (newest.get(n.url) !== n.id) { setPush(db, n.id, 'merged'); continue }
    const ds = devices(db) // fresh each time: a push may have dropped a device
    let ok = 0, transient = ds.length > 0
    for (const d of ds) { const r = await pushTo(db, d, payload(n), vk, now); if (r === 'ok') ok++; else if (r === 'fail') transient = false }
    if (!ok && transient && retry(db, n, now)) continue
    setPush(db, n.id, ds.length ? 'sent' : 'none', ok)
  }
}

/** At hub start: what a delivery took over 2 min ago and never finished (the hub died halfway) goes back like a
 *  transient failure, or is 'old' past MAX_AGE ('sent' to no device when its tries are used up). */
export function recover(db: DatabaseSync, now = Date.now()) {
  for (const n of stuck(db, now - 120_000)) if (!retry(db, n, now)) setPush(db, n.id, n.tries >= RETRIES ? 'sent' : 'old')
}

let lastErr = ''
/** One turn of the delivery loop. A failure is logged when its message changes, not every 5 s. */
export const pass = (db: DatabaseSync, v: () => Vapid) => deliver(db, v).then(() => { lastErr = '' }, e => {
  const err = (e as Error).message
  if (err !== lastErr) log('warn', 'push delivery failed', { err })
  lastErr = err
})

let keys: Vapid | undefined
const vapid = () => keys ??= vapidKeys() // made on first use, into data/vapid.json

const PUSH_NOTE: Record<string, string> = { quiet: 'giờ yên lặng, không đẩy', none: 'chưa có máy nào bật thông báo', old: 'hub nhận muộn, không đẩy',
  merged: 'gộp vào thông báo sau' }
// '' when it went out: that is the normal case and a list that says it on every line only hides the lines that say something else
const pushText = (n: NoteRow) => n.push === 'sent' ? (n.pushed ? '' : 'không đẩy tới được máy nào') : n.push ? PUSH_NOTE[n.push] : 'đang gửi'
// the chip carries "Gấp", so the list drops it from the title (the push needs it there, on a lock screen)
const TONE_CHIP = { bad: pill('bad', 'Gấp'), warn: pill('warn', 'Cần xem'), info: '' }

const TONES: NoteTone[] = ['bad', 'warn', 'info']
// server-side filter (a link, no script): the two states of the chips at the top of the list
const FILTERS = [['Tất cả', ''], ['Gấp và Cần xem', 'bad,warn']]
const filterBar = (tones: NoteTone[]) => `<nav class="notify-filter" aria-label="Lọc thông báo">${FILTERS.map(([label, q]) =>
  `<a href="${PAGE}${q ? `?tone=${q}` : ''}"${tones.join() === q ? ' aria-current="true"' : ''}>${label}</a>`).join('')}</nav>`

// the scheduler joins what a failing collector said with " · ": one line each here, never a dot-joined string (docs/ui.md; the scheduler is core)
export const bodyLines = (t: string) => t.split(' · ').map(x => `<span>${esc(x)}</span>`).join('')

function itemList(rows: NoteRow[], now: number, tones: NoteTone[]) {
  if (!rows.length) return empty(tones.length ? 'Không có thông báo Gấp hay Cần xem.' : 'Chưa có thông báo nào.')
  // one heading per Vietnam day (rows are newest first), so "Gấp" of yesterday is found by day, not by scrolling past chatter
  const today = noteDay(now), yesterday = noteDay(Date.parse(today) - 86_400_000)
  const days = Map.groupBy(rows, n => n.day)
  const item = (n: NoteRow) => {
    const pushed = pushText(n)
    // time first: the ledger's left column; the title, its chips, the body (two lines) and, only when worth saying, what became of the push
    return `<li${n.read_at ? '' : ' class="notify-new"'}><time class="measured" datetime="${esc(new Date(n.created_at).toISOString())}" title="${esc(clock(n.created_at))}">${esc(clock(n.created_at).slice(0, 5))}</time>
    <div class="notify-main"><div class="row">${n.read_at ? '' : pill('info', 'Mới')}${TONE_CHIP[n.tone] ?? ''}<a href="${esc(hubPath(n.url))}"><b>${esc(n.tone === 'bad' ? n.title.replace(/^Gấp: /, '') : n.title)}</b></a></div>
    ${n.body ? `<div class="sub notify-body">${bodyLines(plain(n.body))}</div>` : ''}${pushed ? `<div class="sub muted">${esc(pushed)}</div>` : ''}</div></li>`
  }
  return [...days].map(([day, xs]) => `<h3>${day === today ? 'Hôm nay' : day === yesterday ? 'Hôm qua' : esc(ddmm(day))} <span class="muted">${xs.length}</span></h3>
  <ul class="list">${xs.map(item).join('')}</ul>`).join('')
}

function deviceList(ds: Device[], now: number) {
  if (!ds.length) return empty('Chưa có máy nào bật thông báo.')
  // data-device: push.js finds this device's line by the id the hub gave it, so the page never carries a push endpoint
  return `<ul class="list">${ds.map(d => `<li data-device="${d.id}"><b>${esc(d.name)}</b>
    <div class="sub muted"><span>bật ${esc(clock(d.created_at))}</span>, <span>${d.ok_at ? `đẩy được lần cuối ${esc(ago(d.ok_at, now))}` : 'chưa đẩy lần nào'}</span></div>
    ${d.fails ? `<div class="sub warn-t">Đẩy lỗi ${d.fails} lần liền: ${esc(d.error ?? '')}</div>` : ''}</li>`).join('')}</ul>`
}

const SCRIPT = readFileSync(join(import.meta.dirname, 'push.js'))
const scriptTag = `<script src="${PAGE}/push.js?v=${createHash('sha256').update(SCRIPT).digest('hex').slice(0, 12)}" defer></script>`

function page(v: View, tones: NoteTone[]) {
  const rows = listNotes(v.db, 100, tones), ds = devices(v.db), n = unread(v.db)
  const push = `<div class="notify-push" data-key="${esc(vapid().publicKey)}" data-csrf="${esc(v.csrf)}">
    <p data-say role="status">Cần JavaScript để bật thông báo trên máy này.</p>
    <div class="inline" data-acts hidden><button type="button" data-act="on">Bật thông báo trên máy này</button><button type="button" class="ghost" data-act="test" hidden>Gửi thử tới máy này</button></div>
    </div>
    <p class="sub muted">Mỗi máy bấm bật một lần. 23:00 đến 07:00 chỉ đẩy việc Gấp; mọi thông báo vẫn nằm trong danh sách.</p>
    <p class="sub muted">Báo khi: Claude trả lời hoặc hỏi lại, “Duyệt và làm” xong, việc chạy nền xong, lượt lỗi; cảnh báo Gấp; nguồn lỗi hai lần liền. Mỗi việc một lần một ngày.</p>
    <h3>Máy đã bật</h3>${deviceList(ds, v.now)}`
  // the button first: on a phone it would sit under up to 100 notifications
  const body = board(section('Thông báo đẩy', push, ds.length ? `${ds.length} máy` : '', 'push', { cls: 'notify-pushbox' })
    + section('Đã báo', filterBar(tones) + itemList(rows, v.now, tones), n ? `${n} chưa đọc` : '', 'list', { cls: 'notify-items' })) + scriptTag
  // seen now; this page still showed them as new. A filtered page hides the rest, so it marks only the rows it showed
  if (tones.length) for (const r of rows) markRead(v.db, r.id, { only: true, now: v.now })
  else if (rows.length) markRead(v.db, rows[0].id, { now: v.now })
  return body
}

const intParam = (req: Req) => { const n = Number(req.params.id); return Number.isInteger(n) && n > 0 ? n : 0 }
// the device the request came from (core/access.ts, by tailnet IP); 'local' is a browser on the hub's own machine at 127.0.0.1
const deviceName = (req: Req) => !req.who || req.who === 'local' ? `${hostname()} (127.0.0.1)` : req.who

// The ledger of what was reported: a day heading with its count over a hairline, then a row per notification (time in its own
// column, the title underlined, two lines of body). Unread rows carry the amber rule; the current filter is marked like a tab.
const CSS = `
.notify-items .list > li { display: grid; grid-template-columns: 3rem minmax(0, 1fr); gap: 0 var(--space-sm); align-items: baseline; padding-left: var(--space-sm) } /* every row keeps the gutter the unread rule sits in, so the times line up */
.notify-items .list > li.notify-new { box-shadow: inset 2px 0 0 var(--accent) }
.notify-items time { font-size: var(--text-xs); color: var(--muted) }
.notify-main { display: grid; gap: var(--space-3xs); min-width: 0 }
.notify-body span { display: block }
.notify-body { color: var(--ink-2); overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden }
.notify-push { display: grid; gap: var(--space-sm) }
.notify-push [hidden] { display: none }
.notify-pushbox b { font-weight: 500 }
/* the title is a link: underlined, so it does not read as a bold word (core's .list a is bare until hover) */
.notify-items .list a { text-decoration: underline; text-decoration-color: var(--rule-2); text-decoration-thickness: 1px; text-underline-offset: 0.2em }
@media (hover: hover) { .notify-items .list a:hover { text-decoration-color: var(--accent) } }
.notify-items .list b { font-weight: 500 }
.notify-items h3 { margin-top: var(--space-lg); padding-bottom: var(--space-xs); border-bottom: 1px solid var(--rule-2); font-size: var(--text-sm); color: var(--ink-2) }
.notify-items .notify-filter + h3 { margin-top: 0 }
.notify-items h3 + .list > li:first-child { padding-top: var(--space-sm) }
.notify-filter { display: flex; flex-wrap: wrap; gap: var(--space-xs); margin-bottom: var(--space-sm) }
.notify-filter a { display: inline-flex; align-items: center; min-height: 36px; padding: 0 var(--space-xs); font-size: var(--text-sm); font-weight: 500;
  color: var(--muted); text-decoration: none; transition: color var(--dur-micro) var(--ease-out) }
.notify-filter a[aria-current] { color: var(--ink); box-shadow: inset 0 -2px 0 var(--accent) }
@media (hover: hover) { .notify-filter a:hover { color: var(--ink) } }
@media (pointer: coarse) { .notify-filter a { min-height: 44px } }
/* beside the push panel: one column of two on a tablet, two of three from 80rem, three of four from 120rem */
@media (min-width: 80rem) { .board > .notify-items { grid-column: span 2 } .notify-pushbox { position: sticky; top: calc(var(--bar-h) + var(--gap)) } } /* the switch stays in reach beside a long list */
@media (min-width: 120rem) { .board > .notify-items { grid-column: span 3 } }
`

export const notifyModule: Module = {
  id: 'notify', title: 'Thông báo', group: 'ops',
  css: CSS,
  init(db) { initNotify(db); initDevices(db); bell.href = PAGE },
  // serve mode, not paused: a preview (HUB_PAUSE=*) lists notifications but never pushes
  start(db) {
    recover(db)
    let busy = false
    setInterval(() => {
      if (busy) return
      busy = true
      void pass(db, vapid).finally(() => { busy = false })
    }, EVERY_MS).unref()
  },
  routes: [
    { method: 'GET', path: PAGE, handle: (req, v): Res => {
      const asked = (req.query.get('tone') ?? '').split(',')
      return { title: 'Thông báo', body: page(v, TONES.filter(t => asked.includes(t))), noRefresh: true }
    } },
    { method: 'GET', path: `${PAGE}/push.js`, handle: (): Res => ({ file: SCRIPT, type: 'text/javascript; charset=utf-8' }) },
    { method: 'POST', path: `${PAGE}/subscribe`, handle: (req, v): Res => {
      const [endpoint, p256dh, auth] = ['endpoint', 'p256dh', 'auth'].map(k => (req.form.get(k) ?? '').trim())
      const why = checkSub(endpoint, p256dh, auth)
      if (why) return { json: { ok: false, why } }
      saveDevice(v.db, { name: deviceName(req), endpoint, p256dh, auth })
      return { json: { ok: true, why: '', id: devices(v.db).find(d => d.endpoint === endpoint)?.id } } // push.js marks this device's line
    } },
    { method: 'POST', path: `${PAGE}/test`, handle: async (req, v): Promise<Res> => {
      const d = devices(v.db).find(x => x.endpoint === req.form.get('endpoint'))
      if (!d) return { json: { ok: false, why: 'hub không có máy này, bấm Bật thông báo lại.' } }
      const ok = await pushTo(v.db, d, { title: 'Thử thông báo', body: `${d.name} nhận được thông báo của hub.`, url: PAGE, tag: 'test' }, vapid()) === 'ok'
      const after = devices(v.db).find(x => x.id === d.id)
      return { json: { ok, why: ok ? '' : after ? `dịch vụ đẩy trả ${after.error}.` : 'trình duyệt đã bỏ đăng ký này, bấm Bật thông báo lại.' } }
    } },
    { method: 'GET', path: `${PAGE}/go/:id`, handle: (req, v): Res => {
      const n = getNote(v.db, intParam(req))
      if (!n) return { redirect: PAGE }
      markRead(v.db, n.id, { only: true })
      return { redirect: hubPath(n.url) }
    } },
  ],
}
