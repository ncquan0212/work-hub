// The runner's side of the build module (plan §18, D32): takes queued build_jobs one at a time, builds the app's release
// APK with Gradle, installs it with adb on the device, and records a notification. src/runner/main.ts ticks it next to
// the Develop turns. Tested with a fake gradlew and a fake adb (test/build.test.ts).
import { execFile, spawn } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { relative } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import type { App } from '../../config.ts'
import { cut } from '../../core/html.ts'
import { log } from '../../core/log.ts'
import { notify } from '../../lib/notify.ts'
import { childEnv } from '../../runner/runner.ts'
import { getJob, gradleProject, initBuild, serial, setJob, type Job } from './store.ts'

const run = promisify(execFile)
const LOG_MAX = 12_000, BUILD_MAX_MS = 45 * 60_000, INSTALL_MAX_MS = 20 * 60_000 // a 230 MB APK over a 4G relay: ~10 min

export type BuildOptions = { db: DatabaseSync; apps: App[]; devices: Record<string, string>; adb: string; gradlew?: string }

const alive = (pid: number | null) => { if (!pid) return false; try { process.kill(pid, 0); return true } catch { return false } }
const dur = (ms: number) => ms < 60_000 ? `${Math.round(ms / 1000)} giây` : `${Math.floor(ms / 60_000)} phút ${Math.round(ms % 60_000 / 1000)} giây`

/** What Gradle says went wrong: the line after "* What went wrong:", else its last error line. */
export function gradleError(out: string) {
  const lines = out.split('\n').map(l => l.trim())
  const i = lines.indexOf('* What went wrong:')
  return (i >= 0 ? lines.slice(i + 1).find(Boolean) : lines.reverse().find(l => /^e: |error:|FAILURE/.test(l))) ?? ''
}
/** adb install's failure, in words the owner can act on. */
export function installError(out: string, device: string) {
  if (/UPDATE_INCOMPATIBLE|signatures do not match/.test(out)) return `khác chữ ký với bản trên ${device}: gỡ app trên máy rồi build lại`
  if (/VERSION_DOWNGRADE/.test(out)) return `versionCode thấp hơn bản trên ${device}`
  if (/INSUFFICIENT_STORAGE/.test(out)) return `${device} hết bộ nhớ`
  return out.match(/Failure \[[^\]]+\]/)?.[0] ?? cut(out.split('\n').filter(Boolean).pop(), 200)
}

export class Builds {
  readonly o: BuildOptions
  private current: Promise<void> | null = null
  constructor(o: BuildOptions) { this.o = o; initBuild(o.db) }

  /** One pass: a job marked running whose runner died fails; otherwise, with nothing running, the oldest queued job starts.
   *  One job at a time for the whole hub: Gradle and React Native are heavy, and the Mac also runs Develop turns. */
  tick(): Promise<void> | null {
    const { db } = this.o
    if (this.current) return null
    for (const j of db.prepare(`select * from build_jobs where status = 'running'`).all() as Job[])
      if (!alive(j.pid)) setJob(db, j.id, { status: 'failed', ended_at: Date.now(), error: 'runner dừng giữa chừng' })
    const j = db.prepare(`select * from build_jobs where status = 'queued' order by id limit 1`).get() as Job | undefined
    if (!j || db.prepare(`update build_jobs set status = 'running', started_at = ?, pid = ? where id = ? and status = 'queued'`).run(Date.now(), process.pid, j.id).changes === 0) return null
    this.current = (j.kind === 'connect' ? this.connect(j) : this.build(j))
      .catch(e => this.fail(j, (e as Error).message))
      .finally(() => { this.current = null })
    return this.current
  }

  private appendLog(id: number, text: string) {
    const cur = getJob(this.o.db, id)?.log ?? ''
    setJob(this.o.db, id, { log: (cur + text).slice(-LOG_MAX) })
  }

  private fail(j: Job, why: string) {
    const { db } = this.o
    setJob(db, j.id, { status: 'failed', ended_at: Date.now(), error: cut(why, 300) })
    log('warn', 'build failed', { job: j.id, err: why })
    const app = this.o.apps.find(a => a.key === j.app)
    const title = j.kind === 'connect' ? `Không kết nối được ${j.device}` : `Build ${app?.name ?? j.app} lỗi`
    try { notify(db, { key: `build:${j.id}`, title, body: cut(why, 300), url: `/develop/build/job/${j.id}`, tone: 'warn' }) } catch { /* never fails the job */ }
  }

  /** Runs a command, its output appended to the job's log as it comes (saved every 2 s). Resolves with the exit code and
   *  the whole output; killed past `max`. */
  private stream(j: Job, cmd: string, args: string[], cwd: string, max: number) {
    return new Promise<{ code: number | null; out: string }>(resolve => {
      const child = spawn(cmd, args, { cwd, env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'] })
      let out = '', pending = ''
      const flush = () => { if (pending) { this.appendLog(j.id, pending); pending = '' } }
      const take = (b: Buffer) => { const s = b.toString(); out = (out + s).slice(-200_000); pending += s }
      child.stdout!.on('data', take); child.stderr!.on('data', take)
      const tick = setInterval(flush, 2000)
      const cap = setTimeout(() => { pending += `\n[hub dừng: quá ${Math.round(max / 60_000)} phút]\n`; child.kill('SIGTERM') }, max)
      const done = (code: number | null) => { clearInterval(tick); clearTimeout(cap); flush(); resolve({ code, out }) }
      child.on('close', done)
      child.on('error', e => { pending += `\n${e.message}\n`; done(-1) })
    })
  }

  private adb(...args: string[]) { return run(this.o.adb, args, { timeout: 30_000, env: childEnv() }).then(r => r.stdout + r.stderr, e => String((e as { stdout?: string }).stdout ?? '') + String((e as Error).message)) }

  /** Connects to the device's fixed port, then checks adb sees it as a device. */
  private async reach(ip: string) {
    await this.adb('connect', serial(ip))
    return (await this.adb('-s', serial(ip), 'get-state')).trim() === 'device'
  }

  async build(j: Job) {
    const { db } = this.o
    const app = this.o.apps.find(a => a.key === j.app), ip = this.o.devices[j.device]
    if (!app?.repo || !ip) throw new Error(!ip ? `không có máy ${j.device} trong adbDevices` : `app ${j.app} không có repo`)
    const cwd = j.cwd || app.repo, g = gradleProject(app, cwd)
    if (!g || !existsSync(cwd)) throw new Error(`không thấy project Gradle của ${app.name} trong ${cwd}`)
    // what is built: the tree as it is now, other sessions' uncommitted work included (owner 2026-11-19: build anyway)
    const git = (...a: string[]) => run('git', ['-C', cwd, '--no-optional-locks', ...a], { timeout: 15_000 }).then(r => r.stdout.trim(), () => '')
    const [head, status] = await Promise.all([git('rev-parse', '--short', 'HEAD'), git('status', '--porcelain')])
    setJob(db, j.id, { step: 'build', commit_hash: head || null, dirty: status ? status.split('\n').length : 0 })

    const started = Date.now()
    const b = await this.stream(j, this.o.gradlew ?? './gradlew', ['--console=plain', ...g.tasks], g.root, BUILD_MAX_MS)
    if (b.code !== 0) throw new Error(`Gradle lỗi: ${gradleError(b.out) || `exit ${b.code}`}`)
    // both come from this run (a task Gradle found up to date leaves its older file, which is still this tree's)
    for (const f of [g.aab, g.apk]) if (!existsSync(f)) throw new Error(`Gradle xong nhưng không thấy ${f}`)
    const built = Date.now() - started

    setJob(db, j.id, { step: 'install' })
    if (!await this.reach(ip)) throw new Error(`không kết nối được ${j.device} (${serial(ip)}). Máy khởi động lại thì bật Gỡ lỗi không dây và nhập cổng ở trang Build`)
    const sent = Date.now()
    const i = await this.stream(j, this.o.adb, ['-s', serial(ip), 'install', '-r', g.apk], cwd, INSTALL_MAX_MS)
    if (i.code !== 0 || !/\bSuccess\b/.test(i.out)) throw new Error(`cài lỗi: ${installError(i.out, j.device)}`)

    const pkg = await this.adb('-s', serial(ip), 'shell', 'dumpsys', 'package', app.pkg)
    const name = pkg.match(/versionName=(\S+)/)?.[1], code = pkg.match(/versionCode=(\d+)/)?.[1]
    const version = name ? `${name}${code ? ` (${code})` : ''}` : null
    setJob(db, j.id, { status: 'done', step: null, ended_at: Date.now(), version })
    const mb = Math.round(statSync(g.apk).size / 1e6)
    log('info', 'build installed', { job: j.id, app: app.key, version })
    try {
      notify(db, { key: `build:${j.id}`, title: `Đã cài ${app.name}${version ? ` ${version}` : ''} lên ${j.device}`,
        body: `Build ${dur(built)}, chuyển ${mb} MB và cài ${dur(Date.now() - sent)}. Commit ${head || '?'}${status ? `, có thay đổi chưa commit` : ''}. AAB cho Play ở ${relative(cwd, g.aab)}.`, url: `/develop/build/job/${j.id}` })
    } catch { /* never fails the job */ }
  }

  /** After a reboot: Wireless debugging is on again at a new port. Connect there, switch adbd to the fixed port 5555
   *  (`adb tcpip`, lasts until the next reboot), connect to that. */
  async connect(j: Job) {
    const ip = this.o.devices[j.device]
    if (!ip || !j.port) throw new Error(!ip ? `không có máy ${j.device} trong adbDevices` : 'thiếu cổng')
    setJob(this.o.db, j.id, { step: 'connect' })
    const at = `${ip}:${j.port}`
    const c = await this.adb('connect', at)
    this.appendLog(j.id, `adb connect ${at}: ${c}`)
    if (!/connected to/.test(c)) throw new Error(`không kết nối được ${at}: ${cut(c, 160)}. Kiểm cổng ở Gỡ lỗi không dây (cổng kết nối, không phải cổng ghép nối)`)
    this.appendLog(j.id, `adb tcpip 5555: ${await this.adb('-s', at, 'tcpip', '5555')}`)
    let ok = false
    for (let n = 0; n < 8 && !ok; n++) { await new Promise(r => setTimeout(r, n ? 1500 : 500)); ok = await this.reach(ip) }
    await this.adb('disconnect', at) // the Wireless debugging session went away with the restart of adbd
    if (!ok) throw new Error(`đã chuyển sang cổng 5555 nhưng không kết nối được ${serial(ip)}`)
    setJob(this.o.db, j.id, { status: 'done', step: null, ended_at: Date.now() })
  }
}
