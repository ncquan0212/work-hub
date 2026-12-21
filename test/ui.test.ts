// Shared UI helpers: number formats, the board and its rail, the alert list, and token contrast (WCAG) in both colour modes.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { board, ddmm, plainError, rail, section, usd } from '../src/core/html.ts'
import { alertList } from '../src/core/pages.ts'
import { CSS } from '../src/core/style.ts'
import type { Alert, View } from '../src/core/types.ts'

test('usd: the unit follows the figure, vi-VN separators, a missing value is a dash', () => {
  assert.equal(usd(2190), '2.190 US$')
  assert.equal(usd(0.0522, 4), '0,0522 US$')
  assert.equal(usd(111.76, 2), '111,76 US$')
  assert.equal(usd(null), 'chưa có') // gate 19 (Console redesign): a missing value is words, not a dash
  assert.equal(ddmm('2026-11-30'), '30/11')
})

test('plainError: raw english becomes a Vietnamese reason per source; unknown text stays, cut', () => {
  assert.equal(
    plainError("RC XRemote: The operation was aborted due to timeout · Crashlytics XRemote: 429 RESOURCE_EXHAUSTED Quota exceeded for quota metric 'Read Requests'"),
    'RC XRemote: quá thời gian chờ, Crashlytics XRemote: bị giới hạn lượt gọi (429)')
  // a message that is already Vietnamese is kept (it names the cause; "login" in it is not a login error), and a bare number is not an HTTP status
  assert.equal(plainError('Google: configstore/firebase-tools.json hỏng: chạy lại npx firebase-tools login', 200), 'Google: configstore/firebase-tools.json hỏng: chạy lại npx firebase-tools login')
  assert.equal(plainError('Build XRemote: heap 512 MB is too small'), 'Build XRemote: heap 512 MB is too small')
  assert.equal(plainError('Jira: HTTP 503 (qua Chrome)'), 'Jira: nguồn báo lỗi phía họ (5xx)')
  assert.equal(plainError('Jira: HTTP 401'), 'Jira: không có quyền hoặc hết đăng nhập')
  assert.equal(plainError('RC XRemote: fetch failed; Crashlytics Idol Call: 429 quota'), 'RC XRemote: không kết nối được, Crashlytics Idol Call: bị giới hạn lượt gọi (429)', 'the track collector joins with "; "')
  assert.equal(plainError('Jira: 401 Unauthorized'), 'Jira: không có quyền hoặc hết đăng nhập')
  assert.match(plainError('x'.repeat(200)), /^x{69}…$/)
})

test('board: panels marked as rail move to a stack of their own; no rail keeps the old single grid', () => {
  const plain = board(section('A', '<p>a</p>') + section('B', '<p>b</p>'))
  assert.match(plain, /^<div class="board">/); assert.doesNotMatch(plain, /split|rail/)
  const split = board(section('A', '<p>a</p>', '', 'a') + section('B', '<p>b</p>', '', 'b', { zone: 'rail' }) + rail('<section id="c"></section>'), { sticky: true })
  assert.match(split, /^<div class="split"><div class="board"><section[^>]*id="a"/)
  assert.match(split, /<div class="rail is-sticky"><section[^>]*id="b".*<section id="c">/s)
  assert.doesNotMatch(split.split('<div class="rail')[0], /id="b"|id="c"/, 'rail panels are not left in the main grid')
  assert.equal(rail(''), '', 'an empty block leaves no marker')
})

const v = { csrf: 'x' } as View
const alert = (i: number, tone: Alert['tone'] = 'warn'): Alert => ({ tone, text: `App ${i}: việc ${i}`, href: `/ops#a${i}` })
test('alert list: every line has its own "Xem" link; past three lines the rest folds, urgent ones never do', () => {
  const six = alertList([1, 2, 3, 4, 5, 6].map(i => alert(i)), v)
  assert.equal((six.match(/class="alert-go" href="\/ops#a\d"/g) ?? []).length, 6)
  assert.equal((six.match(/<li class="alert-extra">/g) ?? []).length, 3)
  assert.match(six, /Xem thêm 3/)
  const urgent = alertList([1, 2, 3, 4, 5].map(i => alert(i, 'bad')), v)
  assert.doesNotMatch(urgent, /alert-extra|Xem thêm/, 'five urgent lines all stay visible')
  assert.doesNotMatch(alertList([alert(1), alert(2)], v), /more-toggle/, 'a short list has no toggle')
  // one meaning of "urgent" for the red number on the tab and for what the fold never hides: a failed source (label Lỗi) counts in both
  const failed = (i: number): Alert => ({ ...alert(i), tone: 'warn', label: 'Lỗi' })
  const mixed = alertList([alert(1, 'bad'), failed(2), failed(3), failed(4), alert(5)], v)
  assert.doesNotMatch(mixed.split('<li class="alert-extra">')[0], /Xem thêm/); assert.equal((mixed.match(/<li class="alert-extra">/g) ?? []).length, 1, 'four urgent lines stay, only the amber one folds')
  assert.doesNotMatch(mixed, /aria-label="Hiện hết/, 'the visible label names the checkbox')
})

test('core pages: the health fold does not call what never ran "chạy tốt"; the layout CSS keeps its from-48rem rules (review 01/12)', async () => {
  const { healthSection } = await import('../src/core/pages.ts')
  const m = (id: string) => ({ id, title: id, group: 'ops', collect: async () => ({}), every: 60 }) as any
  const html = healthSection([m('a'), m('b'), m('c'), m('d')], { a: { ok: true, at: 1, dataAt: 1 }, b: { ok: false, at: 1, error: 'boom' }, c: { ok: false, at: 1, unset: 'chưa cấu hình x' } } as any, 2)
  assert.match(html, /<summary>1 nguồn chạy tốt, 2 chưa chạy hay chưa cấu hình, xem từng nguồn<\/summary>/, 'a: ran; c: not set up; d: never ran')
  // from 48rem there is no fold: the label is gone and the checkbox is not a tab stop; touch never turns the label back on
  assert.match(CSS, /@media \(min-width: 48rem\) \{ \.more-toggle \{ display: none \} \}/)
  assert.doesNotMatch(CSS.match(/@media \(pointer: coarse\) \{\s*\.tabs a[^}]*\}[^}]*\}/)![0], /\.more-label/)
  assert.match(CSS, /\.rail \{[^}]*align-items: start/, 'two rail panels side by side are not stretched to each other')
  const { SLOW, SLOW_EVERY } = await import('../src/core/server.ts')
  assert.deepEqual([...SLOW].sort(), ['ops', 'report', 'track']); assert.equal(SLOW_EVERY, 300)
})

// WCAG contrast from the OKLCH tokens in style.ts, resolved the way the cascade does (dark overrides light, var() aliases)
function tokens(css: string, dark: boolean) {
  const block = (re: RegExp) => css.match(re)?.[1] ?? ''
  const light = block(/:root \{([\s\S]*?)\n\}/), night = block(/@media \(prefers-color-scheme: dark\) \{ :root \{([\s\S]*?)\} \}/)
  const map: Record<string, string> = {}
  for (const src of dark ? [light, night] : [light]) for (const [, k, val] of src.matchAll(/--([\w-]+):\s*([^;]+);/g)) map[k] = val.trim()
  const get = (k: string, depth = 0): string => { const val = map[k]; const m = val?.match(/^var\(--([\w-]+)\)$/); return m && depth < 5 ? get(m[1], depth + 1) : val }
  return get
}
function lum(oklch: string) {
  const m = oklch.match(/oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)/); assert.ok(m, `not an oklch colour: ${oklch}`)
  const L = +m[1] / 100, a = +m[2] * Math.cos(+m[3] * Math.PI / 180), b = +m[2] * Math.sin(+m[3] * Math.PI / 180)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3
  const c = [4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * mm + 1.7076147010 * s].map(x => Math.min(1, Math.max(0, x)))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }

test('tokens: text pairs >= 4.5:1 and control borders >= 3:1 in light and dark', () => {
  const need: [string, string, number][] = [
    ['ink', 'paper-2', 4.5], ['ink-2', 'paper-2', 4.5], ['muted', 'paper-2', 4.5], ['muted', 'paper-3', 4.5],
    ['accent', 'paper-2', 4.5], ['good', 'paper-2', 4.5], ['warn', 'paper-2', 4.5], ['bad', 'paper-2', 4.5],
    ['accent-ink', 'accent-fill', 4.5], ['accent-ink', 'accent-fill-hover', 4.5], ['accent-ink', 'bad-fill', 4.5],
    ['control', 'paper-2', 3], ['control', 'raised', 3],
    ['ink-2', 'accent-soft', 4.5], ['ink', 'warn-bg', 4.5], // the sender label on the owner's bubble (muted was 4.39:1 there), the confirm text
    // Console (2026-12-01): the three grounds carry ink and muted text, amber text sits on all of them, the cool "instrument" blue is read on the panel,
    // the deepest ground (fields, code) and its own tint
    ['ink', 'paper', 4.5], ['ink', 'paper-3', 4.5], ['ink-2', 'paper-3', 4.5], ['muted', 'paper', 4.5], ['accent', 'paper', 4.5], ['accent', 'paper-3', 4.5],
    ['cool', 'paper-2', 4.5], ['cool', 'paper-3', 4.5], ['cool', 'cool-soft', 4.5], ['ink', 'cool-soft', 4.5], ['muted', 'accent-soft', 4.5],
    ['control', 'paper-3', 3],
  ]
  for (const dark of [false, true]) {
    const t = tokens(CSS, dark)
    for (const [fg, bg, min] of need) {
      const r = ratio(t(fg), t(bg))
      assert.ok(r >= min, `${dark ? 'dark' : 'light'} ${fg} on ${bg}: ${r.toFixed(2)} < ${min}`)
    }
  }
})

test('clock: HH:MM dd/mm in Vietnam time, never the vi-VN locale\'s "07:16 01-12"', async () => {
  const { clock } = await import('../src/core/html.ts')
  assert.equal(clock(Date.UTC(2026, 11, 1, 0, 16)), '07:16 01/12')
  assert.equal(clock(Date.UTC(2026, 10, 30, 17, 5)), '00:05 01/12', 'midnight is 00, not 24')
})

test('S1: text over 1 KB is gzipped for a browser that accepts it, small and binary answers are not', async () => {
  const { encode } = await import('../src/core/server.ts')
  const { gunzipSync } = await import('node:zlib')
  const big = '<p>Hôm nay</p>'.repeat(200)
  const z = encode('text/html; charset=utf-8', big, 'gzip, deflate, br')
  assert.equal(z.headers['content-encoding'], 'gzip'); assert.ok(Buffer.byteLength(z.body) < big.length / 5, 'repeated markup shrinks a lot')
  assert.equal(gunzipSync(z.body as Buffer).toString(), big, 'and comes back as it was')
  assert.deepEqual(encode('text/html', big, '').headers, { vary: 'accept-encoding' }, 'a client that did not ask gets it plain, and caches are told')
  assert.equal(encode('text/html', 'short', 'gzip').headers['content-encoding'], undefined)
  assert.deepEqual(encode('image/png', Buffer.alloc(5000), 'gzip').headers, {}, 'a stored image is already compressed')
  assert.equal(encode('application/json', JSON.stringify({ a: 'x'.repeat(2000) }), 'gzip').headers['content-encoding'], 'gzip', '/live replies too')
})

test('S5, S2: every page starts with a skip link to <main>; a slow page says its real interval', async () => {
  const { layout } = await import('../src/core/layout.ts')
  const nav = [{ path: '/', label: 'Hôm nay' }, { path: '/ops', label: 'Vận hành' }]
  const html = layout({ title: 'Vận hành', body: '<p>x</p>', nav, active: '/ops', now: 0, refresh: true, every: 300 })
  assert.ok(html.indexOf('class="skip" href="#main"') < html.indexOf('class="top"'), 'before the header, so it is the first Tab stop')
  assert.match(html, /<main class="page" id="main" tabindex="-1">/); assert.equal(html.match(/<h1>/g)?.length, 1)
  assert.match(html, /http-equiv="refresh" content="300"/); assert.match(html, /Tự làm mới mỗi 5 phút/)
  assert.match(layout({ title: 'Hôm nay', body: '', nav, active: '/', now: 0, refresh: true }), /content="60"[^]*Tự làm mới mỗi phút/)
  assert.doesNotMatch(layout({ title: 'x', body: '', nav, active: '/', now: 0, refresh: false }), /http-equiv="refresh"/)
})

test('S4, S14: on touch the tabs and summaries are 44px high; high-contrast mode gets lines where fills told things apart', () => {
  assert.match(CSS, /@media \(pointer: coarse\) \{\s*\.tabs a, details > summary \{ min-height: 44px \}/)
  assert.match(CSS, /@media \(forced-colors: active\) \{[^]*button, \.btn, \.pill, \.tag \{ border: 1px solid ButtonText \}/)
  assert.match(CSS, /--control-h: 40px/); assert.doesNotMatch(CSS, /min-height: 36px; padding: 0 var\(--space-md\)/, 'a button is as high as the field beside it')
})

// Console redesign (design.md): the system's hard rules, pinned so a later edit cannot drift back to the generated look.
test('Console: the stylesheet starts with the Hallmark stamp, carries both colourways and both faces with Vietnamese', async () => {
  const { readdirSync, existsSync } = await import('node:fs')
  assert.match(CSS.trimStart(), /^\/\* Hallmark · shape: app screen · genre: modern-minimal · theme: Console/, 'gate 20: the stamp is the first non-empty line')
  // light is the theme's "paper" colourway, dark its "graphite": amber is a person, cool blue an instrument
  assert.match(CSS, /--paper: oklch\(98% 0\.006 85\)/); assert.match(CSS, /--paper: oklch\(17% 0\.008 250\)/)
  for (const face of ['Hanken Grotesk', 'Reddit Mono']) for (const subset of ['latin', 'latin-ext', 'vietnamese'])
    assert.ok(existsSync(new URL(`../src/core/fonts/${face.toLowerCase().replace(' ', '-')}-${subset}-${face === 'Reddit Mono' ? 'v5' : 'v12'}.woff2`, import.meta.url)), `${face} ${subset} is in the repo (the upstream version is in the name: the route says immutable)`)
  // the faces the owner reads in must carry every Vietnamese letter: the unicode-range of the vietnamese file covers U+1EA0-1EF9
  assert.match(CSS, /font-family: "Hanken Grotesk"[^}]*hanken-grotesk-vietnamese-v12\.woff2[^}]*U\+1EA0-1EF9/)
  assert.match(CSS, /--font: "Hanken Grotesk", system-ui/); assert.match(CSS, /--mono: "Reddit Mono", ui-monospace/)
  // every font url the CSS names is a file the server serves
  const served = new Set(readdirSync(new URL('../src/core/fonts/', import.meta.url)))
  for (const [, f] of CSS.matchAll(/url\(\/fonts\/([\w.-]+)\)/g)) assert.ok(served.has(f), `${f} is served`)
  const { SECURITY_HEADERS } = await import('../src/core/server.ts')
  assert.match(SECURITY_HEADERS['content-security-policy'], /font-src 'self'/, 'fonts come from the hub itself and nowhere else')
  assert.doesNotMatch(SECURITY_HEADERS['content-security-policy'], /font-src[^;]*(https?:|\*)/)
})

test('Console: no shadow, blur, gradient surface, capital label or "transition: all" in the shared CSS', () => {
  assert.doesNotMatch(CSS, /backdrop-filter/, 'no glass')
  assert.doesNotMatch(CSS, /text-transform:\s*uppercase|font-variant:\s*small-caps/, 'labels are sentence case (Floor 9)')
  assert.doesNotMatch(CSS, /transition:\s*all\b/)
  assert.match(CSS, /--shadow-card: none/); assert.match(CSS, /--shadow-raised: 0 0 0 1px var\(--rule-2\)/, 'a floating thing is told by a line, not a shadow')
  // the select chevron and the dashed swatch of the MA28 legend are drawn with a gradient; neither is a surface
  assert.doesNotMatch(CSS.replace(/select \{[^}]*\}/g, '').replace(/\.legend \.s2 \{[^}]*\}/, ''), /(?:linear|radial|conic)-gradient\(/, 'no gradient on a surface')
  // the focus ring appears at once: no transition on the properties a focused field gets
  assert.doesNotMatch(CSS.match(/input\[type=text\][^{]*\{[^}]*\}/)![0], /transition/)
  // a chip carries status in a 1px line at the chip radius; a count is amber (a person's attention), not red
  assert.match(CSS, /\.pill \{[^}]*border: 1px solid var\(--rule-2\)[^}]*border-radius: var\(--radius-pill\)/)
  assert.match(CSS, /\.count \{[^}]*background: var\(--accent-fill\)/)
})

// The same rules for every module's own CSS (Module.css): a module may not bring its own colours, faces, capitals, blur or heavy weights.
// Each line of the result names the module and the offending text, so the fix is a grep away.
test('Console: module CSS uses tokens only, no capital labels, glass, heavy weights or "transition: all"', async () => {
  const { MODULES } = await import('../src/registry.ts')
  const bad: string[] = []
  const rules: [string, RegExp][] = [
    ['literal colour', /(?:[:\s,(]#[0-9a-fA-F]{6}\b|[:\s,(]#[0-9a-fA-F]{3}\b(?![\w-])|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\()/],
    ['font-family outside a token', /font-family:(?!\s*(?:var\(|inherit))/],
    ['capital or small-caps label', /text-transform:\s*uppercase|font-variant(?:-caps)?:\s*(?:all-)?small-caps/],
    ['glass or blur', /backdrop-filter|filter:\s*blur|drop-shadow\(/],
    ['transition: all', /transition:\s*all\b/],
    ['weight above 600', /font-weight:\s*(?:[7-9]00|bold|bolder)\b/],
    ['gradient surface', /(?<!repeating-)(?:linear|radial|conic)-gradient\(/],
  ]
  for (const m of MODULES) for (const [what, re] of rules) { const hit = (m.css ?? '').match(re); if (hit) bad.push(`${m.id}: ${what}: ${hit[0].trim()}`) }
  assert.deepEqual(bad, [])
})

test('Vận hành ledger: a panel is a box only while it holds something for the owner; its edge is the amber of a person', async () => {
  const { needsYou, ledger, ledgerCss } = await import('../src/modules/ledger.ts')
  assert.equal(needsYou(undefined, []), false, 'a source with no run yet is calm')
  assert.equal(needsYou({ ok: true, at: 1 } as any, []), false)
  assert.equal(needsYou({ ok: false, at: 1, error: 'x' } as any, []), true, 'a failing collector calls')
  assert.equal(needsYou({ ok: true, at: 1 } as any, [{ tone: 'warn', text: 'x' }]), true, 'so does an alert')
  assert.equal(ledger('usage', true), 'usage needs-you'); assert.equal(ledger('usage', false), 'usage usage-calm')
  assert.match(ledgerCss('usage'), /\.usage\.usage-calm \{ background: transparent/)
  // owner 2026-12-01 ("ít màu quá"): the panel that holds something for the owner is a warm tint as well as the amber edge
  assert.match(CSS, /\.needs-you \{ background: color-mix\(in oklab, var\(--accent\) 9%, var\(--paper-2\)\); box-shadow: inset 2px 0 0 var\(--accent\) \}/)
})

test('notify page: a stored body is split into lines for display only, every piece escaped', async () => {
  const { bodyLines } = await import('../src/modules/notify/index.ts')
  const html = bodyLines('Idol Call: ANR · <img src=x onerror=alert(1)>')
  assert.equal(html.match(/<span>/g)?.length, 2, 'one line per " · " part')
  assert.ok(!html.includes('<img'), 'a tag in a body stays text')
  assert.match(html, /&#60;img src=x onerror=alert\(1\)&#62;/)
})
