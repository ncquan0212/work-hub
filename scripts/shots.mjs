// Screenshots of a preview hub through the Chrome DevTools protocol, so the layout viewport is exactly WxH (headless
// --window-size has a floor of ~500px and a flag that inverts the colour scheme). Node's own WebSocket, no dependency; needs
// Google Chrome (CHROME=/path to use another). A dev tool for before/after pictures in a PR, not part of the hub.
// usage:  BASE=http://127.0.0.1:8791 node scripts/shots.mjs <jobs.txt> <outDir>
// job line (one per line):  slug /route width height|full light|dark      e.g.  today /  390 844 light   |   ops /ops 1440 full dark
// `full` captures the whole page (capped at 4200px). TOUCH=1 emulates a touch screen, so `(pointer: coarse)` and `(hover: none)` match and the
// 44px rules show (a phone-width shot without it is a phone-sized desktop). The preview hub: docs/ui.md "Xem thử". Exits 1 if any job fails.
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [jobsFile, outDir] = process.argv.slice(2)
const BASE = process.env.BASE ?? 'http://127.0.0.1:8791'
const port = 9333 + Math.floor(Math.random() * 500)
const prof = mkdtempSync(join(tmpdir(), 'cdp-prof-'))
const chrome = spawn(process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', `--user-data-dir=${prof}`, `--remote-debugging-port=${port}`, 'about:blank'], { stdio: 'ignore' })

const sleep = ms => new Promise(r => setTimeout(r, ms))
let ver
for (let i = 0; i < 50 && !ver; i++) { try { ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json() } catch { await sleep(200) } }
if (!ver) { console.error('chrome did not start'); chrome.kill(); process.exit(1) }

const ws = new WebSocket(ver.webSocketDebuggerUrl)
await new Promise(r => ws.addEventListener('open', r, { once: true }))
let id = 0
const waiting = new Map(), events = []
ws.addEventListener('message', m => {
  const d = JSON.parse(m.data)
  if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id) } else events.push(d)
})
const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
  const i = ++id
  waiting.set(i, d => d.error ? rej(new Error(`${method}: ${d.error.message}`)) : res(d.result))
  ws.send(JSON.stringify({ id: i, method, params, sessionId }))
})

const jobs = readFileSync(jobsFile, 'utf8').trim().split('\n').map(l => l.split(' '))
let ok = 0, failed = 0
for (const [slug, route, w, h, scheme] of jobs) {
  try {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    await send('Page.enable', {}, sessionId)
    const full = h === 'full' // whole page, capped at 4200px: shows every column down to its end
    await send('Emulation.setDeviceMetricsOverride', { width: +w, height: full ? 1100 : +h, deviceScaleFactor: 1, mobile: +w < 600 }, sessionId)
    if (process.env.TOUCH) { await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, sessionId); await send('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' }, sessionId) }
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] }, sessionId)
    events.length = 0
    await send('Page.navigate', { url: BASE + route }, sessionId)
    for (let i = 0; i < 100 && !events.some(e => e.method === 'Page.loadEventFired' && e.sessionId === sessionId); i++) await sleep(100)
    await sleep(600)
    let shot = { format: 'png' }
    if (full) {
      const m = await send('Page.getLayoutMetrics', {}, sessionId)
      shot = { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: +w, height: Math.min(4200, Math.ceil(m.cssContentSize.height)), scale: 1 } }
    }
    const { data } = await send('Page.captureScreenshot', shot, sessionId)
    writeFileSync(join(outDir, `${slug}_${w}${scheme === 'dark' ? '_dark' : ''}${full ? '_full' : ''}.png`), Buffer.from(data, 'base64'))
    await send('Target.closeTarget', { targetId })
    ok++
  } catch (e) { failed++; console.log('FAIL', slug, w, scheme, String(e)) }
}
console.log(`ok ${ok}/${jobs.length}`)
ws.close(); chrome.kill(); try { rmSync(prof, { recursive: true, force: true }) } catch { /* chrome still writing: the OS temp dir takes it */ }
process.exit(failed ? 1 : 0)
