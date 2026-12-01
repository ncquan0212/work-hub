// Build jobs (plan §18, D32), shared by the hub (queues them, shows them) and the runner (runs them: src/modules/build/run.ts).
// Like Develop, the two only talk through this table.
import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { HOME, type App } from '../../config.ts'

// build: Gradle builds the app's release APK, then adb installs it on `device`.
// connect: the device rebooted (its port 5555 is gone); adb connects to the Wireless debugging `port`, then `adb tcpip 5555`
export type JobKind = 'build' | 'connect'
export type JobStatus = 'queued' | 'running' | 'done' | 'failed'
export type Job = { id: number; kind: JobKind; app: string | null; device: string; port: number | null; task_id: number | null
  cwd: string | null; status: JobStatus; step: string | null; log: string; commit_hash: string | null; dirty: number | null
  version: string | null; error: string | null; pid: number | null; created_at: number; started_at: number | null; ended_at: number | null }

export function initBuild(db: DatabaseSync) {
  db.exec(`create table if not exists build_jobs (id integer primary key, kind text not null, app text, device text not null, port integer,
    task_id integer, cwd text, status text not null default 'queued', step text, log text not null default '', commit_hash text, dirty integer,
    version text, error text, pid integer, created_at integer not null, started_at integer, ended_at integer)`)
}

export function queueJob(db: DatabaseSync, j: { kind: JobKind; device: string; app?: string; port?: number; task_id?: number | null; cwd?: string }, now = Date.now()) {
  return Number(db.prepare('insert into build_jobs (kind, app, device, port, task_id, cwd, created_at) values (?, ?, ?, ?, ?, ?, ?)')
    .run(j.kind, j.app ?? null, j.device, j.port ?? null, j.task_id ?? null, j.cwd ?? null, now).lastInsertRowid)
}
export const getJob = (db: DatabaseSync, id: number) => db.prepare('select * from build_jobs where id = ?').get(id) as Job | undefined
export const recentJobs = (db: DatabaseSync, limit = 8) => db.prepare('select * from build_jobs order by id desc limit ?').all(limit) as Job[]
/** The app's job still to finish (queued or running), if any: one at a time per app. */
export const openJob = (db: DatabaseSync, app: string) =>
  db.prepare(`select * from build_jobs where app = ? and status in ('queued', 'running') order by id desc limit 1`).get(app) as Job | undefined
export const setJob = (db: DatabaseSync, id: number, f: Partial<Omit<Job, 'id'>>) => {
  const keys = Object.keys(f)
  if (keys.length) db.prepare(`update build_jobs set ${keys.map(k => `${k} = ?`).join(', ')} where id = ?`).run(...keys.map(k => (f as Record<string, never>)[k] ?? null), id)
}

/** The Gradle project of an app, from its `gradle` file (repo-relative): "app/build.gradle.kts" → the repo itself, module
 *  "app"; "android/app/build.gradle" (React Native) → "android", module "app". null: no Android build file in the config. */
export function gradleProject(app: Pick<App, 'gradle'>, cwd: string) {
  if (!app.gradle) return null
  const mod = dirname(app.gradle)
  const root = join(cwd, dirname(mod)), name = basename(mod)
  // bundleRelease: the signed AAB for Play, as a build by hand makes it (owner 2026-11-19: the build also serves the upload).
  // packageReleaseUniversalApk, AGP's own task (AGP 9.2: BundleToStandaloneApkTask): one APK for every device from the same
  // bundle, signed with the release signingConfig, so the hub never reads a keystore password (AGENTS.md rule 3). Alone it
  // packages the bundle but never signs it: outputs/bundle/ stays old (probe 2026-11-19)
  const out = join(root, name, 'build/outputs')
  return { root, tasks: [`:${name}:bundleRelease`, `:${name}:packageReleaseUniversalApk`],
    aab: join(out, 'bundle/release', `${name}-release.aab`), apk: join(out, 'apk_from_bundle/release', `${name}-release-universal.apk`) }
}

/** adb from the Android SDK: launchd's PATH has no platform-tools, and ANDROID_HOME is unset there. */
export function adbPath(env: NodeJS.ProcessEnv = process.env, home = HOME) {
  const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT
  return [sdk && join(sdk, 'platform-tools', 'adb'), join(home, 'Library/Android/sdk/platform-tools/adb'), join(home, 'Android/Sdk/platform-tools/adb')]
    .find(p => p && existsSync(p)) || 'adb'
}
/** The serial adb uses for a device: its tailnet address on the fixed port `adb tcpip 5555` opened. */
export const serial = (ip: string) => `${ip}:5555`
