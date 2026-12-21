// Build và cài (plan §18, D32): from any of the owner's devices, build an app's release APK on this Mac and install it with
// adb on an Android device reached over Tailscale (`adb tcpip 5555` after a one-time Wireless debugging pairing). The hub
// only queues build_jobs and checks the devices; the runner builds and installs (run.ts). Needs the develop module on
// (its runner runs the jobs).
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { relative } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { ADB_DEVICES, APPS, type App } from '../../config.ts'
import { ago, board, clock, cut, empty, esc, pill, section, stale } from '../../core/html.ts'
import { NotConfigured, type Module, type Req, type Res, type Slot, type View } from '../../core/types.ts'
import { adbPath, getJob, gradleProject, initBuild, openJob, queueJob, recentJobs, serial, type Job } from './store.ts'

const run = promisify(execFile)
type Device = { name: string; ip: string; ok: boolean; versions: Record<string, number> }

/** Apps this copy can build: a repo and an Android build file in the config. */
const buildable = () => APPS.filter((a): a is App & { repo: string; gradle: string } => !!a.repo && !!a.gradle)
const appName = (k: string | null) => APPS.find(a => a.key === k)?.name ?? k ?? ''
const csrfField = (v: View) => `<input type="hidden" name="_csrf" value="${esc(v.csrf)}">`
const intOf = (s: string | null | undefined) => { const n = Number(s); return Number.isInteger(n) && n > 0 ? n : null }

const STATUS: Record<Job['status'], [Parameters<typeof pill>[0], string]> = {
  queued: ['mute', 'chờ'], running: ['info', 'đang chạy'], done: ['ok', 'xong'], failed: ['bad', 'lỗi'],
}
const STEP: Record<string, string> = { build: 'Gradle đang build', install: 'đang chuyển APK và cài', connect: 'đang kết nối' }
const jobPill = (j: Job) => pill(STATUS[j.status][0], j.status === 'running' && j.step ? STEP[j.step] ?? j.step : STATUS[j.status][1])
const jobTitle = (j: Job) => j.kind === 'connect' ? `Kết nối ${j.device}` : `Build ${appName(j.app)}`

/** Develop tasks whose approved turn is editing this repo now: the build may catch their work half done (owner 2026-11-19:
 *  warn, still build). Reads Develop's tables; none (develop off) = none. */
function busyTasks(db: DatabaseSync, repo: string) {
  try {
    return (db.prepare(`select distinct t.id from develop_turns u join develop_tasks t on t.id = u.task_id
      where u.kind = 'execute' and u.status = 'running' and t.repo = ? and t.isolated = 0`).all(repo) as { id: number }[]).map(r => r.id)
  } catch { return [] }
}

/** The task's own worktree when it works in one, else the app's repo (what "Build và cài" on a task page builds). */
function taskTree(db: DatabaseSync, taskId: number | null, app: App & { repo: string }) {
  if (!taskId) return app.repo
  try {
    const t = db.prepare('select repo, isolated, worktree from develop_tasks where id = ?').get(taskId) as { repo: string; isolated: number; worktree: string | null } | undefined
    if (t?.repo === app.key && t.isolated && t.worktree && existsSync(t.worktree)) return t.worktree
  } catch { /* develop off */ }
  return app.repo
}

const CSS = String.raw`
/* Build and install: the device it installs to, one row per app (what is on the phone, and the way to build it), then the jobs as a ledger */
.build-panel { max-width: 64rem }
.build-sheet { grid-column: 1 / -1; grid-template-columns: minmax(0, 1fr) }
@media (min-width: 60rem) { .build-sheet { grid-template-columns: minmax(18rem, 22rem) minmax(0, 1fr) } }
.build-dev { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2xs) var(--space-sm); padding-bottom: var(--space-sm); border-bottom: 1px solid var(--rule); margin-bottom: var(--space-sm) }
.build-dev details { flex-basis: 100% }
.build-dev summary { font-size: var(--text-sm); color: var(--muted); cursor: pointer }
.build-help { flex-basis: 100%; margin: 0 }
.build-connect { margin-top: var(--space-xs) }
.build-connect input { width: 7rem }
.build-app { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--space-2xs) var(--space-sm) }
.build-app-name { grid-column: 1 }
.build-on { grid-column: 1; display: flex; flex-wrap: wrap; gap: var(--space-2xs) }
.build-app > form, .build-app > a { grid-column: 2; grid-row: 1 / span 2; margin: 0 }
.build-busy { grid-column: 1 / -1; margin: 0 }
@media (min-width: 48rem) {
  .build-app { grid-template-columns: 12rem minmax(0, 1fr) auto }
  .build-on { grid-column: 2; grid-row: 1 }
  .build-app > form, .build-app > a { grid-column: 3; grid-row: 1 }
}
.build-job { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2xs) var(--space-sm) }
.build-job .pill { min-width: 4.5rem; justify-content: center }
.build-job > a { flex: 1 1 10rem; min-width: 0 }
.build-job-when { margin-left: auto; color: var(--muted); font-size: var(--text-sm); white-space: nowrap }
.build-job-err { flex-basis: 100%; color: var(--ink-2); font-size: var(--text-sm); overflow-wrap: anywhere }
/* the shared .kv keeps values on one line: a folder path or a long step would widen the page past a phone */
.build-kv dd { white-space: normal; overflow-wrap: anywhere; min-width: 0 }
.build-log { white-space: pre-wrap; overflow-wrap: anywhere; font: 400 var(--text-xs)/1.45 var(--mono); max-height: 70vh; overflow-y: auto; margin: var(--space-sm) 0 0 }
`

function connectForm(v: View, d: Device) {
  return `<form method="post" action="/develop/build/connect" class="inline build-connect">${csrfField(v)}<input type="hidden" name="device" value="${esc(d.name)}">
    <label>Cổng Gỡ lỗi không dây <input type="number" name="port" min="1024" max="65535" inputmode="numeric" required></label>
    <button type="submit" class="ghost">Kết nối lại</button></form>`
}

function deviceBlock(v: View, d: Device) {
  const head = `${pill(d.ok ? 'ok' : 'warn', d.ok ? 'đã kết nối' : 'chưa kết nối')}<b>${esc(d.name)}</b><span class="muted measured">${esc(serial(d.ip))}</span>`
  const help = 'Máy khởi động lại thì cổng 5555 mất: ở máy, bật Tùy chọn nhà phát triển → Gỡ lỗi không dây (cần Wi-Fi), nhập cổng ở dòng “Địa chỉ IP và cổng”.'
  return `<div class="build-dev">${head}${d.ok
    ? `<details><summary>Máy vừa khởi động lại?</summary><p class="sub muted">${esc(help)}</p>${connectForm(v, d)}</details>`
    : `<p class="sub muted build-help">${esc(help)} Máy tắt Tailscale hay ngoài mạng thì bật lại rồi tải lại trang.</p>${connectForm(v, d)}`}</div>`
}

/** The "Build và cài" form for an app; `taskId` builds that task's tree. Used on the board and on a Develop task page.
 *  A ghost button, not the page's primary one: four purple buttons with the same words on /develop/build, and a purple Build
 *  beside the purple Send on a task page, hid which one was the action (DEV-16). With no device reachable it says so on the
 *  button and stays pressable (owner's default 2026-12-01: the build still makes the AAB for Play). */
export function buildForm(v: View, app: App, taskId?: number) {
  const open = openJob(v.db, app.key)
  if (open) return `<a class="btn ghost" href="/develop/build/job/${open.id}">Đang build, xem</a>`
  const names = Object.keys(ADB_DEVICES)
  if (!names.length) return ''
  const devices = v.slot<Device[]>('build')?.data
  const noDevice = !!devices && !devices.some(d => d.ok)
  const device = names.length > 1
    ? `<select name="device" aria-label="Máy">${names.map(n => `<option>${esc(n)}</option>`).join('')}</select>`
    : `<input type="hidden" name="device" value="${esc(names[0])}">`
  // on the Build page the device is named above the buttons; on a task page the button names it
  const label = noDevice ? 'Build (chưa cài được)' : taskId ? `Build và cài${names.length > 1 ? '' : ` lên ${names[0]}`}` : 'Build'
  return `<form method="post" action="/develop/build/${esc(app.key)}" class="inline">${csrfField(v)}${device}${taskId ? `<input type="hidden" name="task" value="${taskId}">` : ''}<button type="submit" class="ghost">${esc(label)}</button></form>`
}

function jobLine(j: Job, now: number) {
  return `<li class="build-job">${jobPill(j)}<a href="/develop/build/job/${j.id}"><b>${esc(jobTitle(j))}</b></a>${j.version ? `<span class="tag">${esc(j.version)}</span>` : ''}
    <span class="build-job-when">${esc(ago(j.created_at, now))}</span>${j.error ? `<span class="build-job-err">${esc(cut(j.error, 120))}</span>` : ''}</li>`
}

function jobPage(v: View, j: Job) {
  // the signed bundle this build made, for the Play upload (a later build of the same tree replaces it)
  const app = APPS.find(a => a.key === j.app), g = j.status === 'done' && app && j.cwd ? gradleProject(app, j.cwd) : null
  const aab = g && existsSync(g.aab) ? relative(j.cwd!, g.aab) : ''
  const took = j.started_at ? ((j.ended_at ?? v.now) - j.started_at) : 0
  const kv = [
    ['Trạng thái', jobPill(j)],
    ['Máy', esc(j.device)],
    j.kind === 'build' && ['Commit', j.commit_hash ? `<span class="tag">${esc(j.commit_hash)}</span>` : 'chưa có'],
    j.kind === 'build' && j.dirty != null && ['Chưa commit', j.dirty ? `<span class="warn-t">${j.dirty} file</span>` : '0'],
    j.version && ['Đã cài', esc(j.version)],
    j.task_id && ['Task', `<a href="/develop/task/${j.task_id}">#${j.task_id}</a>`],
    j.cwd && ['Thư mục', esc(j.cwd)],
    aab && ['AAB cho Play', esc(aab)],
    ['Bấm lúc', esc(clock(j.created_at))],
    took && ['Thời gian', `${Math.floor(took / 60_000)} phút ${Math.round(took % 60_000 / 1000)} giây`],
  ].filter((x): x is string[] => !!x).map(([k, val]) => `<div><dt>${esc(k)}</dt><dd>${val}</dd></div>`).join('')
  const err = j.error ? `<p class="bad-t">${esc(j.error)}</p>` : ''
  const logBody = j.log ? `<pre class="build-log">${esc(j.log.split('\n').slice(-80).join('\n'))}</pre>` : empty(j.status === 'queued' ? 'Chưa chạy: runner nhận việc trong vài giây (một việc một lúc).' : 'Chưa có log.')
  // the facts and the log are one sheet (a seam): the state beside what the build said, not two panels
  return board(`<div class="seam build-sheet">${section(jobTitle(j), `${err}<dl class="kv build-kv">${kv}</dl><p class="sub"><a href="/develop/build">Về Build và cài</a></p>`, `#${j.id}`, 'job')
    + section('Log', logBody, j.status === 'running' ? 'trang tự tải lại mỗi phút; xong có thông báo' : '80 dòng cuối', 'log')}</div>`)
}

function buildPanel(s: Slot<Device[]> | undefined, v: View) {
  const devices = s?.data ?? []
  const apps = buildable().map(a => {
    const busy = busyTasks(v.db, a.key)
    const on = devices.flatMap(d => a.pkg in d.versions ? [`${d.name}: ${d.versions[a.pkg]}`] : [])
    return `<li><div class="build-app"><b class="build-app-name">${esc(a.name)}</b><span class="build-on">${on.map(x => `<span class="tag" title="versionCode trên máy">${esc(x)}</span>`).join('')}</span>${buildForm(v, a)}
      ${busy.length ? `<div class="sub warn-t build-busy">${busy.map(id => `<a href="/develop/task/${id}">task #${id}</a>`).join(', ')} đang sửa repo này: build có thể lấy code đang làm dở</div>` : ''}</div></li>`
  }).join('')
  const jobs = recentJobs(v.db, 5)
  const body = `${stale(s, v.now)}${devices.map(d => deviceBlock(v, d)).join('') || (s?.data ? '' : empty('Đang kiểm máy lần đầu…'))}
    <ul class="list">${apps}</ul>
    ${jobs.length ? `<h3 class="sub muted">Gần đây</h3><ul class="list">${jobs.map(j => jobLine(j, v.now)).join('')}</ul>` : ''}`
  return section('Build và cài', body, 'build release (AAB cho Play và APK) trên Mac mini, cài APK qua adb', 'build', { span: 'all', cls: 'build-panel' })
}

export const build: Module<Device[]> = {
  id: 'build', title: 'Build và cài', group: 'develop', every: 120, timeout: 60, css: CSS,

  init: initBuild,

  /** Which devices adb reaches on their fixed port, and the version of each app on them. `adb connect` is idempotent:
   *  it brings back a device that dropped (network change) without the owner doing anything. */
  async collect({ signal }) {
    const names = Object.entries(ADB_DEVICES)
    if (!names.length) throw new NotConfigured('chưa có adbDevices trong data/config.json (tên máy → IP tailnet của máy Android)')
    if (!buildable().length) throw new NotConfigured('chưa có app nào có repo và gradle trong data/config.json')
    const adb = adbPath()
    const sh = (...a: string[]) => run(adb, a, { timeout: 20_000, signal }).then(r => r.stdout, () => '')
    return Promise.all(names.map(async ([name, ip]): Promise<Device> => {
      await sh('connect', serial(ip))
      const ok = (await sh('-s', serial(ip), 'get-state')).trim() === 'device'
      // --user 0: the owner's own profile; without it pm also asks for Secure Folder (user 150) and prints an error
      const versions: Record<string, number> = {}
      if (ok) for (const m of (await sh('-s', serial(ip), 'shell', 'pm', 'list', 'packages', '--show-versioncode', '--user', '0')).matchAll(/^package:(\S+) versionCode:(\d+)/gm))
        if (APPS.some(a => a.pkg === m[1])) versions[m[1]] = Number(m[2])
      return { name, ip, ok, versions }
    }))
  },

  routes: [
    // its own page, not a panel: on the Develop board it would sit below every task lane, far down on a phone
    // with a device listed the page holds the port field of "Kết nối lại" (typed from the phone's Wireless debugging screen): a
    // reload every minute would empty it (ui.md: a page with a field is noRefresh). Before the first check there is none
    { method: 'GET', path: '/develop/build', handle: (_req: Req, v: View): Res => {
      const s = v.slot<Device[]>('build')
      return { title: 'Build và cài', body: board(buildPanel(s, v)), noRefresh: !!s?.data?.length }
    } },

    // before /develop/build/:app, which would take "connect" as an app key
    { method: 'POST', path: '/develop/build/connect', handle: (req: Req, v: View): Res => {
      const device = req.form.get('device') ?? '', port = intOf(req.form.get('port'))
      if (!Object.hasOwn(ADB_DEVICES, device) || !port || port > 65535) return { title: 'Thiếu thông tin', body: board(section('Không kết nối được', `<p class="bad-t">Cần tên máy trong adbDevices và một cổng từ 1024 đến 65535.</p><a href="/develop/build">Về Build và cài</a>`)), status: 400 }
      return { redirect: `/develop/build/job/${queueJob(v.db, { kind: 'connect', device, port })}` }
    } },
    { method: 'POST', path: '/develop/build/:app', handle: (req: Req, v: View): Res => {
      const app = buildable().find(a => a.key === req.params.app)
      const device = req.form.get('device') || Object.keys(ADB_DEVICES)[0] || ''
      if (!app || !Object.hasOwn(ADB_DEVICES, device)) return { title: 'Không build được', body: board(section('Không build được', `<p class="bad-t">App không có repo và gradle trong config, hoặc chưa có máy trong adbDevices.</p><a href="/develop/build">Về Build và cài</a>`)), status: 400 }
      // a second press (reload, double tap) joins the build already waiting or running
      const open = openJob(v.db, app.key)
      if (open) return { redirect: `/develop/build/job/${open.id}` }
      const task = intOf(req.form.get('task'))
      return { redirect: `/develop/build/job/${queueJob(v.db, { kind: 'build', app: app.key, device, task_id: task, cwd: taskTree(v.db, task, app) })}` }
    } },
    { method: 'GET', path: '/develop/build/job/:id', handle: (req: Req, v: View): Res => {
      const id = intOf(req.params.id), j = id ? getJob(v.db, id) : undefined
      if (!j) return { title: 'Không có việc build', body: board(section('Không tìm thấy', `${empty('Không có việc build với số này.')}<a href="/develop/build">Về Build và cài</a>`)), status: 404 }
      return { title: `${jobTitle(j)} #${j.id}`, body: jobPage(v, j), noRefresh: j.status === 'done' || j.status === 'failed' }
    } },
  ],
}
