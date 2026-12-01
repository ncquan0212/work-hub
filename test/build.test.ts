// Build và cài (plan §18) end to end with a fake gradlew and a fake adb (shell scripts that log their arguments) in a
// temporary git repo: nothing is built, no device is touched.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { ADB_DEVICES, APPS } from '../src/config.ts'
import { openDb } from '../src/core/db.ts'
import type { Req, Res, View } from '../src/core/types.ts'
import { listNotes } from '../src/lib/notify.ts'
import { build, buildForm } from '../src/modules/build/index.ts'
import { Builds, gradleError, installError } from '../src/modules/build/run.ts'
import { getJob, gradleProject, initBuild, queueJob } from '../src/modules/build/store.ts'

const skip = process.platform === 'win32' && 'the fakes are shell scripts'

// the fake gradlew writes the APK where AGP's packageReleaseUniversalApk puts it; a FAIL file makes it fail like Gradle
const GRADLEW = `#!/bin/sh
echo "> Task $2"; echo "> Task $3"
if [ -f FAIL ]; then printf '\\n* What went wrong:\\nExecution failed for task ":app:minifyReleaseWithR8".\\n'; exit 1; fi
mkdir -p app/build/outputs/bundle/release && echo aab > app/build/outputs/bundle/release/app-release.aab
mkdir -p app/build/outputs/apk_from_bundle/release && echo apk > app/build/outputs/apk_from_bundle/release/app-release-universal.apk
echo "BUILD SUCCESSFUL"
`
// the fake adb logs every call; ADB_MODE in a file next to it picks a failure
const ADB = (dir: string) => `#!/bin/sh
echo "$@" >> "${dir}/adb.log"
mode=$(cat "${dir}/adb.mode" 2>/dev/null)
[ "$1" = "-s" ] && shift 2
case "$1" in
  connect) if [ "$mode" = "down" ]; then echo "failed to connect to $2"; else echo "connected to $2"; fi ;;
  get-state) if [ "$mode" = "down" ]; then echo "error: device not found" >&2; exit 1; else echo device; fi ;;
  install) if [ "$mode" = "sig" ]; then echo "Performing Streamed Install"; echo "adb: failed to install: Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: Existing package signatures do not match newer version; ignoring!]"; exit 1; fi
           echo "Performing Streamed Install"; echo Success ;;
  shell) printf '    versionCode=33 minSdk=26 targetSdk=36\\n    versionName=1.0.32\\n' ;;
  tcpip) echo "restarting in TCP mode port: 5555" ;;
  *) echo ok ;;
esac
`

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'hub-build-'))
  const repo = join(dir, 'repo')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', repo])
  writeFileSync(join(repo, 'gradlew'), GRADLEW); chmodSync(join(repo, 'gradlew'), 0o755)
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'add', 'gradlew'])
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init'])
  writeFileSync(join(repo, 'dirty.txt'), 'x') // one uncommitted file
  const adb = join(dir, 'adb'); writeFileSync(adb, ADB(dir)); chmodSync(adb, 0o755)
  const db = openDb(':memory:')
  const app = { key: 'x', name: 'XRemote', pkg: 'com.x', repo, gradle: 'app/build.gradle.kts' }
  const b = new Builds({ db, apps: [app], devices: { Fold: '100.64.0.9' }, adb })
  const adbLog = () => existsSync(join(dir, 'adb.log')) ? readFileSync(join(dir, 'adb.log'), 'utf8') : ''
  return { dir, repo, db, b, adbLog, mode: (m: string) => writeFileSync(join(dir, 'adb.mode'), m) }
}

test('build: Gradle builds the universal APK, adb installs it, the version and a notification are recorded', { skip }, async () => {
  const { dir, repo, db, b, adbLog } = setup()
  try {
    const id = queueJob(db, { kind: 'build', app: 'x', device: 'Fold', cwd: repo })
    await b.tick()
    const j = getJob(db, id)!
    assert.equal(j.status, 'done', j.error ?? '')
    assert.equal(j.version, '1.0.32 (33)')
    assert.match(j.commit_hash ?? '', /^[0-9a-f]{7,}$/)
    assert.equal(j.dirty, 1)
    assert.match(j.log, /> Task :app:bundleRelease\n> Task :app:packageReleaseUniversalApk/, 'the signed AAB for Play is built too')
    assert.ok(existsSync(join(repo, 'app/build/outputs/bundle/release/app-release.aab')))
    assert.match(adbLog(), /-s 100\.64\.0\.9:5555 install -r .*app-release-universal\.apk/)
    const n = listNotes(db)[0]
    assert.equal(n.title, 'Đã cài XRemote 1.0.32 (33) lên Fold')
    assert.equal(n.url, `/develop/build/job/${id}`)
    assert.match(n.body, /có thay đổi chưa commit\. AAB cho Play ở app\/build\/outputs\/bundle\/release\/app-release\.aab/)
    assert.equal(b.tick(), null, 'nothing queued')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('build: Gradle failure, wrong signature, device down each fail the job with a reason and a warning', { skip }, async () => {
  const { dir, repo, db, b, adbLog, mode } = setup()
  try {
    writeFileSync(join(repo, 'FAIL'), '')
    const g = queueJob(db, { kind: 'build', app: 'x', device: 'Fold', cwd: repo })
    await b.tick()
    assert.equal(getJob(db, g)!.status, 'failed')
    assert.match(getJob(db, g)!.error!, /Gradle lỗi: Execution failed for task ":app:minifyReleaseWithR8"/)
    assert.doesNotMatch(adbLog(), /install/, 'nothing installed after a failed build')
    assert.equal(listNotes(db)[0].tone, 'warn')

    rmSync(join(repo, 'FAIL'))
    mode('sig')
    const s = queueJob(db, { kind: 'build', app: 'x', device: 'Fold', cwd: repo })
    await b.tick()
    assert.match(getJob(db, s)!.error!, /khác chữ ký với bản trên Fold/)

    mode('down')
    const d = queueJob(db, { kind: 'build', app: 'x', device: 'Fold', cwd: repo })
    await b.tick()
    assert.match(getJob(db, d)!.error!, /không kết nối được Fold \(100\.64\.0\.9:5555\)/)

    // a job the runner was running when it died fails on the next pass, not hangs
    const dead = queueJob(db, { kind: 'build', app: 'x', device: 'Fold', cwd: repo })
    db.prepare(`update build_jobs set status = 'running', pid = 999999 where id = ?`).run(dead)
    mode('')
    assert.equal(b.tick(), null)
    assert.equal(getJob(db, dead)!.status, 'failed')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('build: reconnect after a reboot goes through the Wireless debugging port to the fixed 5555', { skip }, async () => {
  const { dir, db, b, adbLog } = setup()
  try {
    const id = queueJob(db, { kind: 'connect', device: 'Fold', port: 41995 })
    await b.tick()
    assert.equal(getJob(db, id)!.status, 'done', getJob(db, id)!.error ?? '')
    const calls = adbLog().trim().split('\n')
    assert.deepEqual(calls.slice(0, 2), ['connect 100.64.0.9:41995', '-s 100.64.0.9:41995 tcpip 5555'])
    assert.ok(calls.includes('connect 100.64.0.9:5555') && calls.includes('disconnect 100.64.0.9:41995'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('build: messages, the Gradle project of an app, routes', () => {
  assert.equal(gradleError('x\n* What went wrong:\nExecution failed for task \':app:lint\'.\n> boom'), 'Execution failed for task \':app:lint\'.')
  assert.equal(installError('Failure [INSTALL_FAILED_VERSION_DOWNGRADE]', 'Fold'), 'versionCode thấp hơn bản trên Fold')
  const rn = gradleProject({ gradle: 'android/app/build.gradle' }, '/r')!
  assert.equal(rn.root, '/r/android')
  assert.deepEqual(rn.tasks, [':app:bundleRelease', ':app:packageReleaseUniversalApk'])
  assert.equal(rn.aab, '/r/android/app/build/outputs/bundle/release/app-release.aab')
  assert.equal(rn.apk, '/r/android/app/build/outputs/apk_from_bundle/release/app-release-universal.apk')
  assert.equal(gradleProject({}, '/r'), null)

  assert.deepEqual(ADB_DEVICES, { Fold: '100.64.0.9' })
  const db = openDb(':memory:'); initBuild(db)
  const v: View = { now: Date.now(), db, csrf: 'c', slot: () => undefined }
  const post = (path: string, form: Record<string, string>) => {
    const r = build.routes!.find(x => x.method === 'POST' && (x.path === path || x.path === '/develop/build/:app' && path.startsWith('/develop/build/')))!
    return r.handle({ method: 'POST', path, params: { app: path.split('/').pop()! }, query: new URLSearchParams(), form: new URLSearchParams(form), files: [] } as Req, v) as Res
  }
  const app = APPS.find(a => a.repo && a.gradle)!
  const first = post(`/develop/build/${app.key}`, {}) as { redirect: string }
  assert.match(first.redirect, /^\/develop\/build\/job\/\d+$/)
  assert.deepEqual(post(`/develop/build/${app.key}`, {}), first, 'a second press joins the waiting build')
  assert.equal((post('/develop/build/nope', {}) as { status: number }).status, 400)
  assert.equal((post('/develop/build/connect', { device: 'Fold', port: 'abc' }) as { status: number }).status, 400)
  assert.match((post('/develop/build/connect', { device: 'Fold', port: '41995' }) as { redirect: string }).redirect, /job/)
  // the log is a source's text: escaped on the page
  const id = Number(first.redirect.split('/').pop())
  db.prepare('update build_jobs set log = ? where id = ?').run('<script>x</script>', id)
  const page = build.routes!.find(x => x.path === '/develop/build/job/:id')!.handle({ method: 'GET', path: '', params: { id: String(id) }, query: new URLSearchParams(), form: new URLSearchParams(), files: [] } as Req, v) as { body: string }
  assert.ok(page.body.includes('&#60;script&#62;') && !page.body.includes('<script>x'))
  // the page renders before the first device check
  const bp = build.routes!.find(x => x.method === 'GET' && x.path === '/develop/build')!.handle({ method: 'GET', path: '/develop/build', params: {}, query: new URLSearchParams(), form: new URLSearchParams(), files: [] } as Req, v) as { body: string }
  assert.match(bp.body, /Đang build, xem/, 'the app with a queued build links to it')
})

test('build: with a device listed the page holds the port field and is not reloaded every minute; before the first check it is (S7)', () => {
  const db = openDb(':memory:'); initBuild(db)
  const get = (data?: object[]) => build.routes!.find(x => x.method === 'GET' && x.path === '/develop/build')!.handle({ method: 'GET', path: '/develop/build', params: {}, query: new URLSearchParams(), form: new URLSearchParams(), files: [] } as Req,
    { now: Date.now(), db, csrf: 'c', slot: () => data ? { ok: true, at: 1, data } : undefined } as View) as { body: string; noRefresh?: boolean }
  const down = get([{ name: 'Fold', ip: '100.64.0.9', ok: false, versions: {} }])
  assert.match(down.body, /name="port"/); assert.equal(down.noRefresh, true, 'a number typed from the phone would be wiped by the reload')
  assert.equal(get([{ name: 'Fold', ip: '100.64.0.9', ok: true, versions: {} }]).noRefresh, true, 'also folded under "Máy vừa khởi động lại?"')
  const first = get(); assert.doesNotMatch(first.body, /name="port"/); assert.ok(!first.noRefresh, 'still checking the devices: the page follows')
})

test('build: the button is a ghost one, says "Build" on the Build page, and "chưa cài được" when no device answers (DEV-07, DEV-16)', () => {
  const db = openDb(':memory:'); initBuild(db)
  const app = APPS.find(a => a.repo && a.gradle)!
  const form = (data?: object[], task?: number) => buildForm({ now: Date.now(), db, csrf: 'c', slot: () => data ? { ok: true, at: 1, data } : undefined } as View, app, task)
  const up = [{ name: 'Fold', ip: '100.64.0.9', ok: true, versions: {} }], down = [{ name: 'Fold', ip: '100.64.0.9', ok: false, versions: {} }]
  assert.match(form(up), /<button type="submit" class="ghost">Build<\/button>/, 'the device is named above the buttons on the Build page')
  assert.match(form(up, 5), /class="ghost">Build và cài lên Fold<\/button>/, 'on a task page the button names it')
  assert.match(form(down), /class="ghost">Build \(chưa cài được\)<\/button>/); assert.match(form(down, 5), /Build \(chưa cài được\)/, 'still pressable: the build makes the AAB for Play')
  assert.match(form(), /class="ghost">Build<\/button>/, 'before the first device check it is not claimed to be down')
})
