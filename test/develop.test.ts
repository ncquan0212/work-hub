// Develop pieces that differ from one copy or one OS to the next: the AI adapter (lib/claude.ts), Chrome off when the
// config names no browser, images without sips, the one-runner lock. No AI is run: the CLI is never called.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { DatabaseSync } from 'node:sqlite'
import { runInNewContext } from 'node:vm'
import { openDb } from '../src/core/db.ts'
import type { Req, View } from '../src/core/types.ts'
import { binary, parse, rulePath } from '../src/lib/claude.ts'
import { develop } from '../src/modules/develop/index.ts'
import { addMessage, createTask, initStore, queueTurn, saveImages, setStatus, storable, taskFiles } from '../src/modules/develop/store.ts'
import { beatRunner, claimRunner, releaseRunner, STALE_MS } from '../src/runner/runner.ts'

const SRC = join(import.meta.dirname, '../src')

test('claude: deny rules by absolute path, POSIX and Windows', () => {
  assert.equal(rulePath('/Users/x/Code/work-hub/data', 'darwin'), '//Users/x/Code/work-hub/data')
  assert.equal(rulePath('/home/x/work-hub/data', 'linux'), '//home/x/work-hub/data')
  // Claude Code matches POSIX-normalised paths on Windows
  assert.equal(rulePath('C:\\Users\\x\\Code\\work-hub\\data', 'win32'), '//c/Users/x/Code/work-hub/data')
})

test('claude: the CLI is CLAUDE_BIN, a known place, then PATH; on Windows never an npm .cmd', () => {
  const none = () => false
  assert.equal(binary({ CLAUDE_BIN: '/x/claude' }, 'darwin', none), '/x/claude')
  assert.equal(binary({}, 'linux', none), 'claude')
  assert.throws(() => binary({ CLAUDE_BIN: 'C:\\npm\\claude.cmd' }, 'win32', none), /claude\.exe/)
  assert.throws(() => binary({ PATH: 'C:\\npm' }, 'win32', p => p.endsWith('claude.cmd')), /native/)
  assert.match(binary({ PATH: 'C:\\npm;C:\\bin' }, 'win32', p => p.endsWith('claude.exe') && p.includes('bin')), /claude\.exe$/)
})

test('claude: stream-json lines as neutral events', () => {
  const p = (o: unknown) => parse(JSON.stringify(o))
  assert.deepEqual(p({ type: 'system', subtype: 'init', model: 'claude-opus-5-5', session_id: 's' }), [{ kind: 'model', model: 'claude-opus-5-5' }, { kind: 'session' }])
  assert.deepEqual(p({ type: 'user', isReplay: true, message: {} }), [{ kind: 'ack' }])
  assert.deepEqual(p({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: 'a.txt' } }, { type: 'text', text: 'ok' }] } }),
    [{ kind: 'tool', name: 'Write', input: { file_path: 'a.txt' }, file: 'a.txt' }, { kind: 'text', text: 'ok' }])
  assert.deepEqual(p({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'a.txt' } }] } }), [{ kind: 'tool', name: 'Read', input: { file_path: 'a.txt' } }], 'a read is not an edit')
  assert.deepEqual(p({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: '…' }] } }), [{ kind: 'text', text: '' }], 'thinking still counts as speaking')
  assert.deepEqual(p({ type: 'system', subtype: 'background_tasks_changed', tasks: [{}, {}] }), [{ kind: 'jobs', pending: 2 }])
  // an Artifact watch is ambient: it never ends, a turn must not wait on it
  assert.deepEqual(p({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'm1', task_type: 'monitor_ws', ambient: true }] }), [{ kind: 'jobs', pending: 0 }])
  assert.deepEqual(p({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.4, result: 'xong' }), [{ kind: 'end', ok: true, cost: 0.4, subtype: 'success', text: 'xong' }])
  assert.deepEqual(p({ type: 'result', subtype: 'error_during_execution', is_error: true }), [{ kind: 'end', ok: false, cost: null, subtype: 'error_during_execution', text: undefined }])
  assert.deepEqual([parse('not json'), parse('null'), parse('5')], [[], [], []])
})

/** Runs `code` (an ES module) in a node of its own, with the config file `config` (JSON text). */
function withConfig(config: string, code: string) {
  const dir = mkdtempSync(join(tmpdir(), 'hub-cfg-'))
  try {
    writeFileSync(join(dir, 'config.json'), config)
    return spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, HUB_CONFIG: join(dir, 'config.json'), HUB_DATA: dir } })
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

test('chrome: no browsers in the config = no Chrome box, no Chrome from a crafted form, no --chrome', () => {
  const r = withConfig('{}', `
    import { ai, chromeOn, parseMode, SYSTEM_RULES, RC_RULE } from '${SRC}/modules/develop/prompts.ts'
    import { develop } from '${SRC}/modules/develop/index.ts'
    import { openDb } from '${SRC}/core/db.ts'
    import { initStore } from '${SRC}/modules/develop/store.ts'
    const db = openDb(':memory:'); initStore(db)
    const page = develop.routes.find(r => r.method === 'GET' && r.path === '/develop/new').handle({ query: new URLSearchParams() }, { now: 0, db, csrf: 'c', slot: () => undefined })
    const args = ai.turnArgs({ session_started: 0, session_id: 's', model: null, effort: null, ultracode: 0, chrome: 1, isolated: 0 }, 'discuss', SYSTEM_RULES).join(' ')
    console.log(JSON.stringify({ chromeOn, chrome: parseMode(new URLSearchParams('chrome=1')).chrome, box: page.body.includes('name="chrome"'), flag: /--chrome|chrome-guard/.test(args), rc: RC_RULE }))`)
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(JSON.parse(r.stdout), { chromeOn: false, chrome: 0, box: false, flag: false, rc: '' })
})

test('ai: an AI with no adapter is a clear error, unless Develop is off', () => {
  const load = `import('${SRC}/modules/develop/prompts.ts').then(() => console.log('ok'), e => console.log(e.message))`
  assert.match(withConfig('{"ai":"codex"}', load).stdout, /"ai": "codex" chưa được hỗ trợ/)
  assert.equal(withConfig('{"ai":"codex","modules":["report"]}', load).stdout.trim(), 'ok')
})

test('chrome guard fails closed: a bad event or an unreadable config refuses the tool (exit 2)', () => {
  const guard = join(SRC, 'runner/chrome-guard.ts')
  const run = (input: string, env: NodeJS.ProcessEnv = process.env) => spawnSync(process.execPath, [guard], { input, encoding: 'utf8', env })
  const list = JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'x', tool_name: 'mcp__claude-in-chrome__list_connected_browsers' })
  assert.equal(run(list).status, 0, 'a good event with a readable config passes')
  assert.equal(run('not json').status, 2)
  const dir = mkdtempSync(join(tmpdir(), 'hub-cfg-'))
  try {
    writeFileSync(join(dir, 'config.json'), '{ broken')
    const r = run(list, { ...process.env, HUB_CONFIG: join(dir, 'config.json') })
    assert.equal(r.status, 2); assert.match(r.stderr, /chặn/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('images without sips: PNG/JPEG/WebP/GIF kept as they came up to 3.5 MB; HEIC and larger ones skipped', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64')
  const webp = Buffer.from('RIFF\0\0\0\0WEBPVP8 '), heic = Buffer.from('\0\0\0\x18ftypheic')
  const big = Buffer.concat([png, Buffer.alloc(4 * 1024 * 1024)])
  assert.deepEqual([png, webp, heic, big].map(b => storable(b, false)), [true, true, false, false])
  assert.deepEqual([heic, big].map(b => storable(b, true)), [true, true], 'sips takes HEIC and shrinks large ones')
  const db = openDb(':memory:'); initStore(db)
  const task = createTask(db, { title: 't', body: '', repo: 'x' })
  const dir = mkdtempSync(join(tmpdir(), 'hub-img-'))
  try {
    const { ids, skipped } = await saveImages(db, task, 7, [{ data: png }, { data: heic }, { data: webp }, { data: big }], dir, false)
    assert.equal(ids.length, 2); assert.equal(skipped, 2)
    const fs = taskFiles(db, task)
    assert.deepEqual(fs.map(f => f.mime), ['image/png', 'image/webp'])
    assert.ok(readFileSync(fs[0].path).equals(png), 'the bytes as they came'); assert.match(fs[1].path, /\.webp$/)
    assert.equal(readdirSync(dir).length, 2, 'nothing else left on disk')
  } finally { rmSync(dir, { recursive: true, force: true }); db.close() }
})

test('runner lock: one runner at a time by heartbeat in hub.db; a restart or a dead holder goes through', () => {
  const db = openDb(':memory:'); initStore(db)
  const t0 = 1_000_000, dead = 2 ** 22 + 12345 // above any pid macOS or Linux hands out by default
  assert.equal(claimRunner(db, process.pid, t0), null, 'first runner takes the slot')
  assert.equal(claimRunner(db, dead, t0 + 5_000), process.pid, 'a second one leaves while the first beats')
  beatRunner(db, process.pid, t0 + STALE_MS)
  assert.equal(claimRunner(db, dead, t0 + STALE_MS + 5_000), process.pid, 'the beat keeps it')
  assert.equal(claimRunner(db, dead, t0 + 2 * STALE_MS + 1), null, 'a beat older than STALE_MS: taken over')
  // the holder died without cleaning up (killed outright): its row is fresh but its pid is gone
  assert.equal(claimRunner(db, process.pid, t0 + 2 * STALE_MS + 2), null, 'a fresh beat of a dead pid does not hold it')
  // a restart: the old runner removes its row on exit, the new one starts at once
  releaseRunner(db, process.pid)
  assert.equal(claimRunner(db, dead, t0 + 2 * STALE_MS + 3), null)
  db.close()
})

test('runner main: exits with a message when Develop is off in the config', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-cfg-'))
  try {
    writeFileSync(join(dir, 'config.json'), '{"modules":["report"]}')
    const out = execFileSync(process.execPath, [join(SRC, 'runner/main.ts')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, HUB_CONFIG: join(dir, 'config.json'), HUB_DATA: dir } })
    assert.equal(out, '')
    assert.deepEqual(readdirSync(dir), ['config.json'], 'no hub.db opened')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('claude: context, its size, compact and the commands, from lines as probed (2026-11-16)', () => {
  const p = (o: unknown) => parse(JSON.stringify(o))
  const usage = { input_tokens: 2, cache_creation_input_tokens: 45008, cache_read_input_tokens: 0, output_tokens: 4 }
  assert.deepEqual(p({ type: 'assistant', parent_tool_use_id: null, message: { model: 'claude-haiku-5-5', content: [{ type: 'text', text: 'hi' }], usage } }),
    [{ kind: 'text', text: 'hi' }, { kind: 'context', used: 45010, model: 'claude-haiku-5-5' }])
  assert.deepEqual(p({ type: 'assistant', parent_tool_use_id: 'toolu_1', message: { model: 'claude-haiku-5-5', content: [], usage } }), [{ kind: 'text', text: '' }], "a subagent's call is not the session's context")
  assert.deepEqual(p({ type: 'assistant', parent_tool_use_id: null, local_command_source: '<local-command-stdout>## Context', message: { model: '<synthetic>', content: [{ type: 'text', text: '## Context Usage' }], usage: { input_tokens: 0 } } }),
    [{ kind: 'text', text: '## Context Usage' }, { kind: 'local' }], "a local command's answer: no context figure, it stands for the ack")
  assert.deepEqual(p({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.36, result: 'hi',
    modelUsage: { 'claude-haiku-4-5-20251001': { contextWindow: 200000 }, 'claude-haiku-5-5': { contextWindow: 200000, maxOutputTokens: 128000 } } }).filter(e => e.kind === 'window'),
    [{ kind: 'window', model: 'claude-haiku-4-5-20251001', tokens: 200000 }, { kind: 'window', model: 'claude-haiku-5-5', tokens: 200000 }])
  assert.deepEqual(p({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 45102, post_tokens: 3997 } }), [{ kind: 'compact', auto: false, before: 45102 }])
  assert.deepEqual(p({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto' } }), [{ kind: 'compact', auto: true, before: null }])
  assert.deepEqual(p({ type: 'system', subtype: 'commands_changed', commands: [{ name: 'compact', description: 'Free up\n context', argumentHint: '<instructions>', builtin: true }, { name: 'doctor', description: 'x' }, { description: 'no name' }] }),
    [{ kind: 'commands', list: [{ name: 'compact', description: 'Free up context', hint: '<instructions>' }] }])
})

test('commands go in as they are, the rest framed as the owner\'s words; the turn\'s rules are in its system prompt', async () => {
  const { isCommand } = await import('../src/lib/claude.ts')
  for (const s of ['/compact', '/code-review high', '  /context', '/ponytail:ponytail-review', '/compact\ngiữ quyết định']) assert.ok(isCommand(s), s)
  for (const s of ['/Users/me/a.kt lỗi ở đây', 'xem /context', '/', '// comment', '/-x']) assert.ok(!isCommand(s), s)
  const { executeNote, executePrompt, firstDiscussPrompt, replyPrompt, taskPreamble, turnRules } = await import('../src/modules/develop/prompts.ts')
  const t = { id: 7, title: 'Dọn code', body: 'Màn paywall', jira_key: null, session_started: 1, isolated: 0, worktree: null, branch: null } as unknown as Parameters<typeof turnRules>[0]
  assert.equal(replyPrompt('/simplify'), '/simplify'); assert.equal(executeNote('/compact'), '/compact'); assert.equal(executePrompt(t, ' /simplify '), '/simplify')
  assert.match(replyPrompt('chào'), /^Owner trả lời[^]*"""\nchào\n"""/)
  assert.match(executePrompt(t, ''), /Owner đã DUYỆT/)
  assert.match(executePrompt({ ...t, session_started: 0 }, 'nhanh'), /Màn paywall[^]*Owner đã DUYỆT[^]*nhanh/, 'a session that never saw the task gets it')
  assert.equal(firstDiscussPrompt({ ...t, body: '/code-review high' }), '/code-review high')
  assert.match(firstDiscussPrompt(t), /^Task #7: Dọn code[^]*Màn paywall/)
  assert.match(taskPreamble(t), /Màn paywall[^]*Tin kế tiếp là lệnh/)
  // the task's repo first, the others with their paths (owner 2026-11-16, plan §13)
  const repos = [{ key: 'xr', name: 'XRemote', repo: '/c/xr' }, { key: 'xc', name: 'XCast', repo: '/c/xc' }], tx = { ...t, repo: 'xr' }
  const [discuss] = turnRules(tx, 'discuss', repos), [execute] = turnRules(tx, 'execute', repos)
  const [iso] = turnRules({ ...tx, isolated: 1, worktree: '/w/xr-task7', branch: 'hub/task-7' }, 'execute', repos)
  assert.match(discuss, /Task #7[^]*Repo chính của task: XRemote[^]*- XCast: \/c\/xc[^]*đừng đề nghị tách task[^]*CLAUDE\.md[^]*TRAO ĐỔI/)
  assert.doesNotMatch(discuss, /THỰC HIỆN\./); assert.doesNotMatch(discuss, /- XRemote:/, 'the own repo is not among the others')
  assert.match(discuss, /"- \[ \] XCast: …"/, 'a checklist across repos names the repo of each step')
  assert.match(execute, /Sửa repo khác chỉ khi việc đã duyệt có nhắc[^]*mỗi repo định sửa, chạy git status/)
  assert.match(iso, /worktree riêng của task: \/w\/xr-task7[^]*Repo khác chỉ đọc/)
  assert.doesNotMatch(turnRules({ ...tx }, 'discuss', [repos[0]])[0], /Các repo khác/, 'one repo: nothing about others')
  assert.match(execute, /THỰC HIỆN[^]*git status[^]*Không push/); assert.match(execute, /\/tên là lệnh/)
  assert.doesNotMatch(discuss + execute, /Màn paywall|Dọn code/, 'title and description stay out of the system prompt: they may be Jira text')
  // with images, the text goes last: claude reads a command only from the last block (probe 2026-11-16)
  const { message } = await import('../src/lib/claude.ts')
  const line = JSON.parse(message('/code-review high', [{ mime: 'image/png', data: Buffer.from('x') }]))
  assert.deepEqual(line.message.content.map((b: { type: string }) => b.type), ['image', 'text']); assert.equal(line.message.content.at(-1).text, '/code-review high')
})

// ---- the task page and the board, rendered in this process (fixture config, in-memory db): plan §19 Phase 0, DEV-01/06/13 ----
const dv = (db: DatabaseSync, now = Date.now()): View => ({ now, db, csrf: 'c', slot: () => undefined })
const req = (path: string, params: Record<string, string> = {}, query = '') => ({ method: 'GET', path, params, query: new URLSearchParams(query), form: new URLSearchParams(), files: [] }) as Req
const route = (path: string) => develop.routes!.find(r => r.method === 'GET' && r.path === path)!
const taskBody = (db: DatabaseSync, id: number) => (route('/develop/task/:id').handle(req('', { id: String(id) }), dv(db)) as { body: string }).body
const live = (db: DatabaseSync, id: number, after = 0) => (route('/develop/task/:id/live').handle(req('', { id: String(id) }, `after=${after}`), dv(db)) as { json: { messages: string[]; steps: string; status: string } }).json
const board = (db: DatabaseSync) => develop.panel!(undefined, dv(db))
const queueTurnFor = (db: DatabaseSync, id: number) => queueTurn(db, id, 'discuss', 'p')
const fresh = () => { const db = openDb(':memory:'); initStore(db); return db }
const turn = (db: DatabaseSync, task: number, status: string, error: string | null, endedAt: number, auto = 0) =>
  db.prepare('insert into develop_turns (task_id, kind, prompt, status, error, created_at, ended_at, auto) values (?, ?, ?, ?, ?, ?, ?, ?)').run(task, 'discuss', 'p', status, error, endedAt - 10, endedAt, auto)

test('develop: #latest is the newest message that is not the hub\'s own note, so a link lands on what Claude said (DEV-01)', () => {
  const db = fresh(), t = createTask(db, { title: 'Báo cáo', body: '', repo: 'x' })
  addMessage(db, t, 'owner', 'làm đi', 1000); addMessage(db, t, 'claude', 'Câu hỏi: B hay C?', 2000); addMessage(db, t, 'system', 'Hub tự compact sau 55 phút không dùng', 3000)
  const ids = (html: string) => [...html.matchAll(/<div class="(msg(?: me)?|develop-sys)"( id="latest")? data-id="(\d+)"/g)].map(m => `${m[3]}${m[2] ? '*' : ''}`)
  assert.deepEqual(ids(taskBody(db, t)), ['1', '2*', '3'], 'the note after Claude does not take #latest')
  assert.deepEqual(ids(live(db, t).messages.join('')), ['1', '2*', '3'], '/live uses the same rule, so chat.js and the page agree')
  addMessage(db, t, 'owner', 'B', 4000)
  assert.deepEqual(ids(taskBody(db, t)), ['1', '2', '3', '4*'], 'what the owner wrote last is the end of the talk')
  const notes = fresh(), n = createTask(notes, { title: 'n', body: '', repo: 'x' })
  addMessage(notes, n, 'system', 'a', 1000); addMessage(notes, n, 'system', 'b', 2000)
  assert.deepEqual(ids(taskBody(notes, n)), ['1', '2*'], 'only notes: the last one, as before')
})

test('develop: a task that waits on the owner after a failed turn says so, on the board and on its page (DEV-06)', () => {
  const db = fresh(), t = createTask(db, { title: 'Đo retention', body: '', repo: 'x' })
  addMessage(db, t, 'owner', 'đo đi', 1000); setStatus(db, t, 'awaiting', 5000)
  turn(db, t, 'done', null, 2000)
  assert.doesNotMatch(board(db), /Lượt lỗi/, 'a turn that ended well: just "Chờ bạn"')
  turn(db, t, 'failed', "You've hit your session limit · resets 3pm", 3000)
  const b = board(db), page = taskBody(db, t)
  // Console redesign: a chip that only repeats its lane's title is dropped (the lane says "Chờ bạn"), so the card in that lane carries just the red chip
  assert.match(b, /Lượt lỗi/, 'the card keeps its column and gets the red chip'); assert.doesNotMatch(b, /<span class="pill warn">Chờ bạn<\/span>/, 'without a second "Chờ bạn" under the lane head'); assert.match(b, /session limit/, 'and the reason, cut to a line')
  assert.match(page, /Lượt lỗi/); assert.match(page, /Lượt gần nhất lỗi: You(?:'|&#39;)ve hit your session limit/)
  // not a failure the owner has to act on: the owner has written since, the hub's own idle compact failed, or the owner stopped it
  addMessage(db, t, 'owner', 'thử lại', 4000); assert.doesNotMatch(board(db), /Lượt lỗi/)
  const idle = fresh(), i = createTask(idle, { title: 'i', body: '', repo: 'x' }); setStatus(idle, i, 'review'); turn(idle, i, 'failed', 'x', 3000, 1)
  assert.doesNotMatch(board(idle), /Lượt lỗi/, 'the owner asked for no idle compact')
  const stopped = fresh(), s = createTask(stopped, { title: 's', body: '', repo: 'x' }); setStatus(stopped, s, 'awaiting'); turn(stopped, s, 'cancelled', 'owner huỷ', 3000)
  assert.doesNotMatch(board(stopped), /Lượt lỗi/)
  // a task Claude is working on is shown as live, not as failed
  const w = fresh(), x = createTask(w, { title: 'w', body: '', repo: 'x' }); turn(w, x, 'failed', 'x', 3000); setStatus(w, x, 'working')
  assert.doesNotMatch(board(w), /Lượt lỗi/)
})

test('develop: the Các bước panel renders Markdown and folds a long step to two lines that open on a tap (DEV-13)', () => {
  const db = fresh(), t = createTask(db, { title: 'Kế hoạch', body: '', repo: 'x' })
  const long = 'đo retention D1 của hai nhánh A và B trên toàn bộ user mới từ ngày 12/11 rồi so với `feature-use-plan.md` §6'
  addMessage(db, t, 'claude', `Các bước:\n- [x] đọc \`feature-use-plan.md\` §6.\n- [ ] ${long}\n- [ ] sửa <b>x</b>`, 1000)
  const panel = live(db, t).steps
  assert.ok(panel.includes('<code>feature-use-plan.md</code> §6.') && !panel.includes('`'), 'backticks become code, none left raw')
  assert.equal(panel.match(/<details class="develop-step">/g)?.length, 1, 'only the long step folds')
  assert.ok(panel.includes(`<summary>${long.slice(0, 20)}`) && panel.includes('<code>feature-use-plan.md</code> §6</summary>'), 'its whole text is inside, in the summary')
  assert.ok(panel.includes('sửa &#60;b&#62;x&#60;/b&#62;') && !panel.includes('<b>'), 'what Claude wrote is escaped')
})

test('develop: money is "111,76 US$" like the figures beside it, never "$111.76" (owner 01/12)', () => {
  const db = fresh(), t = createTask(db, { title: 'Tốn tiền', body: '', repo: 'x' })
  db.prepare('update develop_tasks set cost_usd = 111.76 where id = ?').run(t)
  assert.ok(taskBody(db, t).includes('<span class="big">111,76 US$</span>')); assert.ok(board(db).includes('<span class="develop-cost">111,76 US$</span>'))
  assert.doesNotMatch(taskBody(db, t) + board(db), /\$\s?\d/)
})

test('develop board: nobody working = two lanes and "Claude đang rảnh"; a lane of work appears with its first task (DEV-09)', () => {
  const db = fresh(), t = createTask(db, { title: 'Việc chờ', body: '', repo: 'x' }); setStatus(db, t, 'awaiting')
  const idle = board(db)
  assert.equal(idle.match(/class="develop-lane /g)?.length, 2, 'Chờ bạn and Xong gần đây only'); assert.match(idle, /develop-lanes-2/); assert.match(idle, /Claude đang rảnh/)
  assert.doesNotMatch(idle, /Claude đang làm<\/h3>/, 'no empty middle lane')
  const w = createTask(db, { title: 'Việc chạy', body: '', repo: 'x' }); setStatus(db, w, 'working')
  const busy = board(db)
  assert.equal(busy.match(/class="develop-lane /g)?.length, 3); assert.match(busy, /Claude đang làm 1 task/)
})

test('develop board: finished tasks are one-line rows, the first 8, then a way to all of them (DEV-09)', () => {
  const db = fresh(), now = Date.now()
  for (let i = 0; i < 12; i++) { const t = createTask(db, { title: `Xong số ${i}`, body: '', repo: 'x' }, now - i * 1000); setStatus(db, t, i === 3 ? 'cancelled' : 'done', now - i * 1000) }
  const b = board(db)
  assert.equal(b.match(/class="develop-row"/g)?.length, 8, 'eight rows, not twelve cards'); assert.doesNotMatch(b, /develop-card-title">Xong số/)
  assert.match(b, /Xong gần đây<\/h3><span class="develop-n">12<\/span>/, 'the lane still counts all twelve')
  assert.match(b, /<a href="\/develop\/all">Xem tất cả 12 task<\/a>/); // presentation: the row's words are cells now (state, repo, age, cost), no longer one comma-joined line
  assert.match(b, /develop-row-st">Đã huỷ<\/span>/, 'a cancelled one says so')
  assert.doesNotMatch(board(fresh()), /Xem tất cả/, 'no tasks: no link to them')
})

test('develop board: a card that waits says what Claude asked, its step bar shows once a step is done, its age turns amber after 24 h (DEV-15)', () => {
  const db = fresh(), now = Date.now(), t = createTask(db, { title: 'Phân tích', body: '', repo: 'x' }, now - 30 * 3600_000)
  addMessage(db, t, 'claude', '## Kết luận\nSố **A** hơn B.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n- [ ] bước một\n- [ ] bước hai', now - 30 * 3600_000); setStatus(db, t, 'awaiting', now - 30 * 3600_000)
  const html = develop.panel!(undefined, dv(db, now)) as string
  assert.match(html, /develop-card-ask">Kết luận Số A hơn B\./, 'the last Claude message, without its Markdown marks'); assert.doesNotMatch(html, /\*\*|\|---/)
  assert.doesNotMatch(html, /develop-card-steps/, '0 of 2 steps is not progress')
  assert.match(html, /develop-age is-late/, 'waiting for 30 h')
  assert.doesNotMatch(html, /develop-mode-tag/, 'the mode is shown on the task page, not on every card')
  addMessage(db, t, 'claude', '- [x] bước một\n- [ ] bước hai', now - 1000)
  assert.match(develop.panel!(undefined, dv(db, now)) as string, /develop-card-steps[^]*1\/2 bước/)
})

test('develop task page: status is a fold with a one-line summary, the confirm button is inside a details, Stop is in the typing bubble (DEV-02, 03, 08)', () => {
  const db = fresh(), t = createTask(db, { title: 'Sửa lỗi', body: '', repo: 'x' })
  db.prepare('update develop_tasks set cost_usd = 111.76 where id = ?').run(t)
  addMessage(db, t, 'claude', '- [x] một\n- [ ] hai', 1000); setStatus(db, t, 'awaiting')
  const page = taskBody(db, t)
  assert.match(page, /<section class="panel develop-foldable develop-sum" id="status"><details class="develop-fold" data-fold="status"><summary class="panel-head"><h2>Trạng thái<\/h2><span class="develop-sum-line">[^]*#\d+<\/b><span>111,76 US\$<\/span>/)
  assert.match(page, /id="steps"><details class="develop-fold" data-fold="steps"><summary class="panel-head"><h2>Các bước<\/h2><p class="note">1\/2 xong<\/p>/)
  assert.match(page, /<details class="develop-confirm"><summary>[^]*Duyệt và làm<\/summary>[^]*<button type="submit" name="mode" value="execute">/, 'Claude edits files only after this opens')
  assert.equal(page.match(/value="execute"/g)?.length, 1); assert.doesNotMatch(page, /develop-rules/, 'the two-bullet note under the box is gone')
  assert.match(page, /name="to" value="cancelled" class="danger"/, 'Huỷ task does not look like Đánh dấu xong')
  assert.doesNotMatch(page, /id="typing"/)
  queueTurnFor(db, t); setStatus(db, t, 'working')
  assert.match(taskBody(db, t), /id="typing"[^]*<form method="post" action="\/develop\/task\/\d+\/cancel" class="develop-typing-stop">[^]*>Dừng<\/button>/, 'the stop button is where the owner is looking')
  assert.match(taskBody(db, t), /<p role="status"><span class="develop-dots"/, 'only the words are the live region: the stop button is not read out with every change')
  // while a background job runs, stopping the turn stops the job: the button says so in words (a title is not shown on a phone)
  db.prepare("update develop_turns set status = 'running', waiting = 1 where task_id = ?").run(t)
  assert.match(taskBody(db, t), /class="develop-typing-stop">[^]*>Dừng cả việc chạy nền<\/button>/)
})

test('develop task page: a closed task has "Mở lại" in the place of the box; marking done lands on the status, reopening on the talk (DEV-11)', () => {
  const db = fresh(), t = createTask(db, { title: 'Xong', body: '', repo: 'x' }); setStatus(db, t, 'done')
  const page = taskBody(db, t)
  assert.match(page, /id="compose-off"><p class="develop-hint">Task đã đóng\.<\/p>\s*<form method="post" action="\/develop\/task\/\d+\/status">[^]*name="to" value="awaiting"[^]*Mở lại/)
  assert.doesNotMatch(page, /develop-skip/, 'no box, nothing to skip to')
  const post = (id: number, to: string) => develop.routes!.find(r => r.method === 'POST' && r.path === '/develop/task/:id/status')!.handle({ ...req('', { id: String(id) }), method: 'POST', form: new URLSearchParams({ to }) } as Req, dv(db)) as { redirect: string }
  const open = createTask(db, { title: 'Mở', body: '', repo: 'x' }); setStatus(db, open, 'awaiting')
  assert.equal(post(open, 'done').redirect, `/develop/task/${open}#status`); assert.equal(post(t, 'awaiting').redirect, `/develop/task/${t}#latest`)
})

test('develop: the live panel folds all but the last three actions (DEV-03)', () => {
  const db = fresh(), t = createTask(db, { title: 'Dài', body: '', repo: 'x' })
  queueTurnFor(db, t); const open = db.prepare('select id from develop_turns where task_id = ?').get(t) as { id: number }
  db.prepare("update develop_turns set status = 'running' where id = ?").run(open.id)
  const add = (n: number) => { for (let i = 0; i < n; i++) db.prepare('insert into develop_activity (task_id, turn_id, at, text) values (?, ?, ?, ?)').run(t, open.id, 1000 + i, `Đọc file${i}.kt`) }
  const livePanel = () => (live(db, t) as unknown as { live: string }).live // what chat.js swaps in, the same HTML as the page
  add(3); assert.doesNotMatch(taskBody(db, t) + livePanel(), /develop-acts-more/, 'three or four lines: nothing to fold')
  add(6); const html = taskBody(db, t)
  assert.match(livePanel(), /<details class="develop-acts-more" data-fold="acts">/, '/live folds the same way')
  assert.equal(html.match(/develop-acts-now/g)?.length, 1, 'only the recent list has the bold "now" line, not the folded earlier one')
  assert.match(html, /<details class="develop-acts-more" data-fold="acts"><summary>6 thao tác trước đó<\/summary>/); assert.equal(html.match(/<li><time>/g)?.length, 9, 'none is dropped')
})

test('develop: "Tất cả task" finds a task by its number or by title words without the tone marks (S6)', () => {
  const db = fresh(); createTask(db, { title: 'Tỉ lệ sử dụng tính năng', body: '', repo: 'x' }); createTask(db, { title: 'Đo retention', body: '', repo: 'x', jira_key: 'FAP-148' })
  const find = (q: string) => (route('/develop/all').handle(req('', {}, `q=${encodeURIComponent(q)}`), dv(db)) as { body: string; noRefresh?: boolean })
  const names = (q: string) => [...find(q).body.matchAll(/<strong>([^<]+)<\/strong>/g)].map(m => m[1])
  assert.equal(names('').length, 2, 'both with no query'); assert.deepEqual(names('tinh nang'), ['Tỉ lệ sử dụng tính năng']); assert.deepEqual(names('DO RETENTION'), ['Đo retention'])
  assert.deepEqual(names('#2'), ['Đo retention']); assert.deepEqual(names('fap-148'), ['Đo retention'], 'the Jira key too')
  assert.match(find('khongco').body, /Không có task nào khớp/); assert.equal(find('x').noRefresh, true, 'the page is not reloaded under what is being typed')
  assert.match(find('<b>').body, /value="&#60;b&#62;"/, 'the query is escaped')
})

// ---- chat.js in a fake page: just the DOM its poll and its scrolling touch; fetch and timers belong to the test ----
type Poll = { ok: boolean; json: () => Promise<unknown> }
function chatPage(fetchImpl: () => Promise<Poll>, o: { height?: number } = {}) {
  const log = { into: [] as string[], bottom: 0, removed: [] as string[] }
  const el = (x: object = {}) => ({ dataset: {} as Record<string, string>, textContent: '', className: '', hidden: false, innerHTML: '', placeholder: '', value: '',
    classList: { set: new Set<string>(), add(c: string) { this.set.add(c) }, remove(c: string) { this.set.delete(c) } },
    addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], remove() {}, setAttribute() {}, removeAttribute() {}, matches: () => false, closest: () => null,
    contains: () => false, insertAdjacentHTML() {}, getBoundingClientRect: () => ({ top: 600 }), ...x })
  const children: ReturnType<typeof el>[] = []
  const msgs = el({ dataset: { task: '7', after: '0', vTyping: 't0', vLive: 'l0', vStatus: 's0', vSteps: 'p0' }, children,
    insertAdjacentHTML(_: string, h: string) { children.push(el({ matches: (s: string) => s === '.msg:not(.me)' && h.startsWith('<div class="msg"'), offsetHeight: o.height ?? 100,
      scrollIntoView: (a: { block: string }) => log.into.push(a.block) })) } })
  const bubble = el({ querySelector: () => bubbleText }), bubbleText = el({ textContent: 'Đang đọc file' })
  const latest = el({ removeAttribute: (n: string) => log.removed.push(n) })
  const form = el({ dataset: { state: 'reply' }, querySelector: (s: string) => s === 'textarea' ? ta : el() }), ta = el({ dataset: { base: 'p' }, placeholder: 'p' })
  const err = el(), by: Record<string, unknown> = { 'compose-err': err, 'compose-note': el(), 'compose-off': el(), newmsg: el({ hidden: true }), typing: bubble, latest }
  const timers: (() => Promise<void>)[] = []
  const sandbox = {
    document: { querySelector: (s: string) => s.startsWith('.develop-msgs') ? msgs : s.startsWith('form.') ? form : null, getElementById: (i: string) => by[i] ?? null,
      documentElement: { scrollHeight: 900 }, hidden: false, addEventListener() {} },
    addEventListener() {}, matchMedia: () => ({ matches: true }), localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, innerHeight: 800, scrollY: 0,
    scrollTo: () => { log.bottom++ }, getComputedStyle: () => ({ scrollMarginTop: '80px' }), setTimeout: (f: () => Promise<void>) => timers.push(f), clearTimeout() {}, fetch: fetchImpl,
    Event: class {}, CustomEvent: class {}, FormData: class {}, DOMParser: class {}, Object, Map, Number, String, Promise, Array, Math,
  }
  runInNewContext(readFileSync(join(SRC, 'modules/develop/chat.js'), 'utf8'), sandbox)
  return { log, err, bubble, bubbleText, latest, tick: async () => { await timers.shift()!() } }
}
const reply = (messages: string[] = []) => async (): Promise<Poll> => ({ ok: true, json: async () => ({ messages, after: 9, typing: '', live: '', status: '', steps: '', v: { typing: 't1', live: 'l1', status: 's1', steps: 'p1' },
  state: 'reply', note: '', placeholder: 'p', mode: '' }) })

test('chat.js: after three polls that fail the page says it lost the connection, and takes it back on the first good poll (DEV-14)', async () => {
  let up = false
  const p = chatPage(async () => { if (!up) throw new TypeError('offline'); return reply()() })
  await p.tick(); await p.tick()
  assert.equal(p.err.textContent, '', 'one or two misses are a blip: quiet'); assert.equal(p.bubbleText.textContent, 'Đang đọc file')
  await p.tick()
  assert.equal(p.err.textContent, 'Mất kết nối, đang thử lại'); assert.equal(p.bubbleText.textContent, 'Mất kết nối, đang thử lại', 'the "Claude đang…" bubble stops pretending')
  assert.ok(p.bubble.classList.set.has('is-lost'), 'its dots stop')
  up = true; await p.tick()
  assert.equal(p.err.textContent, ''); assert.ok(!p.bubble.classList.set.has('is-lost'))
  const bad = chatPage(async () => ({ ok: false, json: async () => ({}) })) // a 502 from the tailnet counts like no answer
  await bad.tick(); await bad.tick(); await bad.tick(); assert.equal(bad.err.textContent, 'Mất kết nối, đang thử lại')
})

test('chat.js: a batch of the hub\'s own notes keeps #latest where it was; one that carries #latest takes it (DEV-01)', async () => {
  const note = chatPage(reply(['<div class="develop-sys" data-id="9"><p>Thay đổi so với HEAD</p></div>']))
  await note.tick(); assert.deepEqual(note.log.removed, [])
  const claude = chatPage(reply(['<div class="msg" id="latest" data-id="10">Báo cáo</div>', '<div class="develop-sys" data-id="11">diff</div>']))
  await claude.tick(); assert.deepEqual(claude.log.removed, ['id'])
})

test('chat.js: a new reply taller than the room above the box is read from its top, a short one from the foot (DEV-18)', async () => {
  const tall = chatPage(reply(['<div class="msg" id="latest" data-id="10">Báo cáo dài</div>']), { height: 2000 })
  await tall.tick(); assert.deepEqual(tall.log.into, ['start']); assert.equal(tall.log.bottom, 0)
  const short = chatPage(reply(['<div class="msg" id="latest" data-id="10">Ok</div>']), { height: 200 })
  await short.tick(); assert.deepEqual(short.log.into, []); assert.equal(short.log.bottom, 1)
  const mine = chatPage(reply(['<div class="msg me" data-id="10">chào</div>']), { height: 2000 })
  await mine.tick(); assert.equal(mine.log.bottom, 1, 'what the owner wrote goes to the foot')
})
