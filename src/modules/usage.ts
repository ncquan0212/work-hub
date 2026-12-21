// Usage of the Claude account signed in on this machine (plan §15, D29): the limits `/usage` shows, for the whole
// account (every device, everyone on the shared seat), not just what the hub's tasks spend.
// Claude Code keeps them in ~/.claude.json (cachedUsageUtilization) but refreshes them only now and then: 42 minutes old
// with a session open (probe 2026-11-17). `claude -p /usage` refreshes them in ~2 s with no model call and no tokens,
// the CLI using its own login: the hub never touches the token. The CLI refetches only when its copy is ≥ ~60 s old
// (probe 2026-11-17), so a run every minute gets numbers 1–2 minutes old.
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { HOME } from '../config.ts'
import { ago, clock, cut, empty, esc, num, pill, section, stale, until, usd } from '../core/html.ts'
import { NotConfigured, type Alert, type Module, type Slot } from '../core/types.ts'
import { binary } from '../lib/claude.ts'
import { childEnv } from '../runner/runner.ts'
import { ledger, ledgerCss, needsYou } from './ledger.ts'

const run = promisify(execFile)
// no transcript (it would show as a session under Agent), no MCP servers to start
const ARGS = ['-p', '/usage', '--no-session-persistence', '--strict-mcp-config', '--output-format', 'json']
const STALE_MS = 3 * 60_000 // older than this after a /usage run: the CLI could not fetch (offline, logged out, refused)
export const WARN = 80, BAD = 95

export type Limit = { label: string; percent: number; resetsAt: number | null; locked: string | null }
export type Usage = { fetchedAt: number; limits: Limit[]; extra: { enabled: boolean; used: number; limit: number; currency: string } | null; text: string }

const time = (s: unknown) => { const t = Date.parse(String(s ?? '')); return Number.isFinite(t) ? t : null }
const money = (m: any) => typeof m?.amount_minor === 'number' ? m.amount_minor / 10 ** (m.exponent ?? 2) : 0
const OLD = [['five_hour', 'Phiên 5 giờ'], ['seven_day', 'Tuần'], ['seven_day_opus', 'Tuần, Opus'], ['seven_day_sonnet', 'Tuần, Sonnet']] as const

/** cachedUsageUtilization → the limits to show: `limits[]` when there (a new limit shows up by itself), else the older
 *  per-window fields. Undocumented fields, so anything off gives null rather than a wrong number. */
export function parseUsage(c: any): Omit<Usage, 'text'> | null {
  const u = c?.utilization
  if (!u || typeof c.fetchedAtMs !== 'number') return null
  const locked: Record<string, string | null> = { session: u.five_hour?.locked_reason ?? null, weekly_all: u.seven_day?.locked_reason ?? null }
  const limits: Limit[] = Array.isArray(u.limits)
    ? u.limits.filter((l: any) => typeof l?.percent === 'number').map((l: any) => ({
        label: l.kind === 'session' ? 'Phiên 5 giờ' : l.kind === 'weekly_all' ? 'Tuần'
          : l.kind === 'weekly_scoped' ? `Tuần, ${String(l.scope?.model?.display_name ?? 'riêng')}` : String(l.kind),
        percent: l.percent, resetsAt: time(l.resets_at), locked: locked[l.kind] ?? null }))
    : OLD.filter(([k]) => typeof u[k]?.utilization === 'number')
        .map(([k, label]) => ({ label, percent: u[k].utilization, resetsAt: time(u[k].resets_at), locked: u[k].locked_reason ?? null }))
  if (!limits.length) return null
  const sp = u.spend
  return { fetchedAt: c.fetchedAtMs, limits,
    extra: sp && typeof sp === 'object' ? { enabled: !!sp.enabled, used: money(sp.used), limit: money(sp.limit), currency: String(sp.used?.currency ?? 'USD') } : null }
}

/** /usage's text without the lines the bars already show: what drove usage, from the sessions on this machine. */
export const why = (text: string) => text.split(/\n\s*\n/).filter(p => !/^(You are currently|Current )/.test(p.trim())).join('\n\n').trim()

/** Run /usage so the CLI refetches, then read what it wrote. `file` is ~/.claude.json: read in place, only this key kept. */
export async function refresh(bin: string, file: string, signal?: AbortSignal): Promise<Usage> {
  const start = Date.now()
  let stdout: string
  try {
    const p = run(bin, ARGS, { cwd: tmpdir(), env: childEnv(), timeout: 30_000, signal, encoding: 'utf8', maxBuffer: 1 << 20 })
    p.child.stdin?.end() // an open stdin makes claude wait 3 s for input first (hub log 2026-11-17)
    ;({ stdout } = await p)
  } catch (e) {
    const x = e as NodeJS.ErrnoException & { signal?: string; stderr?: string }
    if (x.code === 'ENOENT') throw new NotConfigured('chưa cài Claude Code (lệnh claude)')
    if (typeof x.code === 'number' || x.signal) // execFile's own message is the command line: say how it ended instead
      throw new Error(`claude /usage thoát ${x.signal ?? `mã ${x.code}`}${x.stderr?.trim() ? `: ${cut(x.stderr, 160)}` : ''}`)
    throw e
  }
  const out = JSON.parse(stdout)
  if (out.is_error) throw new Error(`/usage: ${cut(out.result, 160)}`)
  const u = parseUsage(JSON.parse(readFileSync(file, 'utf8')).cachedUsageUtilization)
  if (!u) throw new Error('không đọc được usage trong ~/.claude.json (Claude Code đổi định dạng?)')
  if (start - u.fetchedAt > STALE_MS) throw new Error(`/usage không lấy được số mới: ${cut(out.result, 160)}`)
  return { ...u, text: why(String(out.result ?? '')) }
}

const live = (l: Limit, now: number) => l.resetsAt == null || l.resetsAt > now // past its reset the number no longer holds
const tone = (l: Limit) => l.locked || l.percent >= BAD ? 'bad' : l.percent >= WARN ? 'warn' : 'ok'
const word = (l: Limit) => l.locked ? pill('bad', 'bị khoá') : l.percent >= BAD ? pill('bad', 'sắp hết') : l.percent >= WARN ? pill('warn', 'gần hết') : ''

/** One line for the Develop board (plan §15 U6). '' while there are no numbers, or the module is off. */
export function usageLine(s: Slot<Usage> | undefined, now: number) {
  const ls = (s?.data?.limits ?? []).filter(l => live(l, now))
  if (!ls.length) return ''
  // a pill per limit, coloured by the alert thresholds (owner 17/11: "cho hiện thành các pill"); the words after all of them,
  // so in the narrow Trạng thái card the pills wrap together and the text follows
  const pills = ls.map(l => pill(tone(l), `${l.label} ${l.locked ? 'bị khoá' : `${l.percent}%`}`)).join('')
  const reset = ls[0].resetsAt ? `${ls[0].label.toLowerCase()} reset ${clock(ls[0].resetsAt)}` : ''
  // "lấy 3 phút trước" is for the tooltip: the line is only worth a second look when the last fetch failed
  const ageNote = `lấy ${ago(s!.data!.fetchedAt, now)}`
  return `<p class="usage-line" title="${esc(ageNote)}"><a href="/ops#usage">Usage Claude</a>${pills}<span class="muted">${esc(reset)}${s!.ok ? '' : `${reset ? ', ' : ''}${esc(ageNote)}, lần lấy cuối lỗi`}</span></p>`
}

// A limit is one line: its name, the bar, the figure; under the bar the reset. The bar is an instrument (cool), amber from the
// warning line, red from the limit.
const CSS = ledgerCss('usage-panel') + String.raw`
.usage-list { display: grid; gap: var(--space-sm); margin: 0; padding: 0; list-style: none }
.usage-list > li { display: grid; grid-template-columns: minmax(5.5rem, 8rem) minmax(0, 1fr) auto; align-items: center; gap: var(--space-3xs) var(--space-sm) }
.usage-n { font-size: var(--text-lg); font-weight: 500; font-variant-numeric: tabular-nums; text-align: right; min-width: 3.5rem }
.usage-bar { appearance: none; -webkit-appearance: none; display: block; width: 100%; height: 4px; border: 0; border-radius: var(--radius-xs); background: var(--paper-3); overflow: hidden; color: var(--cool) }
.usage-bar::-webkit-progress-bar { background: var(--paper-3); border-radius: var(--radius-xs) }
.usage-bar::-webkit-progress-value { background: currentColor; border-radius: var(--radius-xs) }
.usage-bar::-moz-progress-bar { background: currentColor; border-radius: var(--radius-xs) }
.usage-bar.warn { color: var(--warn) }
.usage-bar.bad { color: var(--bad) }
.usage-meta, .usage-line { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-sm); font-size: var(--text-sm); color: var(--muted) }
.usage-list .usage-meta { font-size: var(--text-xs) }
.usage-list .usage-meta, .usage-list > li > p { grid-column: 2 / -1 }
.usage-list > li > p { margin: 0 }
.usage-why pre { white-space: pre-wrap; overflow-wrap: anywhere; font-size: var(--text-xs); color: var(--ink-2) }
.usage-line { grid-column: 1 / -1; margin: 0; gap: var(--space-2xs) var(--space-xs); color: var(--ink-2) }
`

export const usage: Module<Usage> = {
  id: 'usage', title: 'Usage Claude', group: 'ops', zone: 'rail', every: 60, timeout: 40, css: CSS,

  collect: ({ signal }) => refresh(binary(), join(HOME, '.claude.json'), signal),

  panel(s, v) {
    const d = s?.data
    const hot = needsYou(s, this.alerts!(s, v)), o = { cls: ledger('usage-panel', hot) }
    if (!d) return section(this.title, stale(s, v.now) || empty('Đang lấy lần đầu…'), '', 'usage', o)
    const rows = d.limits.map(l => {
      const on = live(l, v.now), w = on ? word(l) : ''
      return `<li><span>${esc(l.label)}</span>
        <progress class="usage-bar ${on ? tone(l) : ''}" value="${on ? Math.min(100, l.percent) : 0}" max="100" aria-label="${esc(l.label)} đã dùng ${on ? esc(l.percent) : 0}%"></progress>
        <span class="usage-n">${on ? `${esc(l.percent)}%` : 'đã reset'}</span>
        ${l.resetsAt || w ? `<div class="usage-meta">${w}${l.resetsAt ? `<span class="measured">reset ${esc(clock(l.resetsAt))}</span>${on ? `<span>${esc(until(l.resetsAt, v.now))}</span>` : ''}` : ''}</div>` : ''}
        ${l.locked && on ? `<p class="bad-t">Bị khoá: ${esc(cut(l.locked, 120))}</p>` : ''}</li>`
    }).join('')
    const x = d.extra
    const cash = (n: number) => x!.currency === 'USD' ? usd(n, 2) : `${num(n, 2)} ${x!.currency}`
    const extra = x ? `<p class="sub">Credit dùng thêm: ${x.enabled ? 'bật' : 'tắt'}, đã dùng ${esc(cash(x.used))} trên hạn mức ${esc(cash(x.limit))}</p>` : ''
    const why = d.text ? `<details class="usage-why"><summary>Vì sao tốn (các session trên máy này)</summary><pre>${esc(d.text)}</pre></details>` : ''
    return section(this.title, `${stale(s, v.now)}<ul class="usage-list">${rows}</ul>${extra}
      <p class="sub muted">Lấy lúc <span class="measured">${esc(clock(d.fetchedAt))}</span>, ${esc(ago(d.fetchedAt, v.now))}</p>${why}`, 'cả tài khoản, mọi máy', 'usage', o)
  },

  alerts(s, v): Alert[] {
    return (s?.data?.limits ?? []).filter(l => live(l, v.now) && tone(l) !== 'ok').map(l => ({
      tone: tone(l) as 'warn' | 'bad', href: '/ops#usage',
      text: `Usage Claude, ${l.label.toLowerCase()}: ${l.locked ? 'bị khoá' : `${l.percent}%`}${l.resetsAt ? `, reset ${clock(l.resetsAt)}` : ''}` }))
  },
}
