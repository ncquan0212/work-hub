// Usage of the Claude account (plan §15): reading cachedUsageUtilization, and a fake `claude` for the /usage run.
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseUsage, refresh, usage, usageLine, why } from '../src/modules/usage.ts'

const NOW = Date.parse('2026-11-17T04:00:00Z')
// the shape Claude Code 2.1.289 wrote on 2026-11-17, trimmed
const cache = (fetchedAtMs: number, session = 42) => ({
  fetchedAtMs,
  utilization: {
    five_hour: { utilization: session, resets_at: '2026-11-17T06:00:00.530671+00:00', locked_reason: null },
    seven_day: { utilization: 23, resets_at: '2026-11-22T14:00:00.530691+00:00', locked_reason: null },
    seven_day_opus: null,
    limits: [
      { kind: 'session', percent: session, resets_at: '2026-11-17T06:00:00.530671+00:00' },
      { kind: 'weekly_all', percent: 23, resets_at: '2026-11-22T14:00:00.530691+00:00' },
      { kind: 'weekly_scoped', percent: 0, resets_at: '2026-11-22T14:00:00+00:00', scope: { model: { id: null, display_name: 'Fable' }, surface: null } },
      { kind: 'something_new', percent: 7, resets_at: null },
      { kind: 'broken' },
    ],
    spend: { used: { amount_minor: 150, currency: 'USD', exponent: 2 }, limit: { amount_minor: 0, currency: 'USD', exponent: 2 }, enabled: true },
  },
})

test('usage: limits[] in order, a new kind by its name, a broken one dropped, credit in units', () => {
  const u = parseUsage(cache(NOW))!
  assert.deepEqual(u.limits.map(l => [l.label, l.percent]), [['Phiên 5 giờ', 42], ['Tuần', 23], ['Tuần, Fable', 0], ['something_new', 7]])
  assert.equal(u.limits[0].resetsAt, Date.parse('2026-11-17T06:00:00.530671Z'))
  assert.deepEqual(u.extra, { enabled: true, used: 1.5, limit: 0, currency: 'USD' })
})

test('usage: without limits[], the per-window fields; anything else is null, never a made-up number', () => {
  const c = cache(NOW, 85) as any
  delete c.utilization.limits
  c.utilization.five_hour.locked_reason = 'rate_limited'
  assert.deepEqual(parseUsage(c)!.limits.map(l => [l.label, l.percent, l.locked]), [['Phiên 5 giờ', 85, 'rate_limited'], ['Tuần', 23, null]])
  for (const bad of [null, {}, { fetchedAtMs: NOW }, { fetchedAtMs: NOW, utilization: { limits: [] } }]) assert.equal(parseUsage(bad), null)
})

test('usage: the text keeps what drove usage, not the lines the bars show', () => {
  const t = 'You are currently using your subscription\n\nCurrent session: 61% used\nCurrent week (all models): 25% used\n\nWhat\'s contributing?\nLast 24h · 2885 requests'
  assert.equal(why(t), 'What\'s contributing?\nLast 24h · 2885 requests')
})

test('usage: alerts from 80% and 95%, none past the reset; the Develop line escapes and says when the last run failed', () => {
  const v = { now: NOW } as any
  const slot = (session: number, ok = true) => ({ ok, at: NOW, data: { ...parseUsage(cache(NOW - 120_000, session))!, text: '' } })
  assert.deepEqual(usage.alerts!(slot(42), v), [])
  assert.deepEqual(usage.alerts!(slot(85), v).map(a => a.tone), ['warn'])
  assert.deepEqual(usage.alerts!(slot(97), v).map(a => a.tone), ['bad'])
  assert.deepEqual(usage.alerts!(slot(97), { now: Date.parse('2026-11-17T07:00:00Z') } as any), []) // the 5-hour window reset at 06:00
  assert.equal(usageLine(undefined, NOW), '')
  const line = usageLine(slot(85, false), NOW)
  assert.match(line, /<span class="pill warn">Phiên 5 giờ 85%<\/span><span class="pill ok">Tuần 23%<\/span>/)
  assert.match(line, /<span class="muted">phiên 5 giờ reset [^<]+, lấy 2 phút trước, lần lấy cuối lỗi<\/span>/)
  const s = slot(10); s.data.limits[0].label = '<b>'
  assert.doesNotMatch(usageLine(s, NOW), /<b>/)
})

test('usage: the extra-credit amounts carry the unit after the figure, a foreign currency keeps its code', () => {
  const v = { now: NOW } as any, slot = (currency: string) => ({ ok: true, at: NOW, dataAt: NOW, data: { ...parseUsage(cache(NOW - 120_000))!, text: '', extra: { enabled: true, used: 1.5, limit: 2190, currency } } }) as any
  assert.match(usage.panel!(slot('USD'), v), /đã dùng 1,50 US\$ trên hạn mức 2\.190,00 US\$<\/p>/)
  assert.match(usage.panel!(slot('EUR'), v), /đã dùng 1,50 EUR trên hạn mức 2\.190,00 EUR<\/p>/)
})

test('usage: a fake claude, numbers it wrote, its error, numbers it could not refresh', { skip: process.platform === 'win32' && 'the fake claude is a shebang script, which spawn cannot run on Windows' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-usage-')), file = join(dir, 'claude.json'), bin = join(dir, 'claude')
  // the fake writes the cache like the CLI does: FAKE_AGE ms old, and answers like `claude -p /usage --output-format json`
  const fake = (age: number, isError = false) => {
    writeFileSync(bin, `#!/usr/bin/env node
require('fs').writeFileSync(${JSON.stringify(file)}, JSON.stringify({ oauthAccount: { emailAddress: 'x' }, cachedUsageUtilization: ${JSON.stringify(cache(0))} }).replace('"fetchedAtMs":0', '"fetchedAtMs":' + (Date.now() - ${age})))
console.log(JSON.stringify({ type: 'result', is_error: ${isError}, result: 'Current session: 42% used\\n\\nLast 24h · 3 requests', local_command: 'usage' }))`)
    chmodSync(bin, 0o755)
  }
  fake(0)
  const u = await refresh(bin, file)
  assert.equal(u.limits[0].percent, 42)
  assert.equal(u.text, 'Last 24h · 3 requests')
  assert.ok(!('oauthAccount' in u))
  fake(10 * 60_000)
  await assert.rejects(refresh(bin, file), /không lấy được số mới/)
  fake(0, true)
  await assert.rejects(refresh(bin, file), /^Error: \/usage:/)
  await assert.rejects(refresh(join(dir, 'missing'), file), { name: 'NotConfigured' })
})
