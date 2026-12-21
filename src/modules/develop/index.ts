// B · Develop board: tasks between the owner and Claude. The owner creates a task (or imports a Jira
// issue), talks it through with Claude (full tools, no edits to the main tree), approves, and Claude works in the repo's
// main working tree, or in the task's own git worktree when the task asks for one (decisions.md D15). The hub only writes rows; the runner service (src/runner/main.ts) runs the turns.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { APPS, ENABLED, REPOS } from '../../config.ts'
import { ago, board, cut, empty, esc, pill, section, TZ, usd } from '../../core/html.ts'
import { inline, md, plain } from '../../core/md.ts'
import type { Alert, Module, Req, Res, Upload, View, Waiting } from '../../core/types.ts'
import { buildForm } from '../build/index.ts'
import { usageLine } from '../usage.ts'
import { ai, chromeOn, firstDiscussPrompt, modeLabel, modelChoice, modelName, parseMode, replyPrompt, taskMessage } from './prompts.ts'
import { activity, addMessage, commandsFor, compactedSince, CONTEXT_WARN, contextShare, createTask, failedTurn, getFile, getTask, HAS_SIPS, kTokens, initStore, listTasks, MAX_IMAGES, messages, openTurn, queueTurn, requestCancel, saveImages, setMode, setStatus, storable, takesReply, resolvedModels, composeState, type ComposeState,
  STATUS_LABEL, taskFiles, turns, type DevFile, type Message, type RunMode, type Task, type TaskStatus, type Turn } from './store.ts'

const TONE: Record<TaskStatus, 'ok' | 'warn' | 'bad' | 'info' | 'mute'> = {
  new: 'mute', discussing: 'info', awaiting: 'warn', working: 'info', review: 'warn', done: 'ok', cancelled: 'mute',
}
const COLUMNS: { title: string; note: string; tone: 'warn' | 'run' | 'ok'; statuses: TaskStatus[]; none: string }[] = [
  { title: 'Chờ bạn', note: 'trả lời, duyệt hoặc xem diff', tone: 'warn', statuses: ['awaiting', 'review', 'new'], none: 'Không có task nào chờ bạn.' },
  { title: 'Claude đang làm', note: 'runner chạy từng lượt', tone: 'run', statuses: ['discussing', 'working'], none: 'Claude đang rảnh.' },
  { title: 'Xong gần đây', note: '14 ngày qua', tone: 'ok', statuses: ['done', 'cancelled'], none: 'Chưa có task nào xong trong 14 ngày.' },
]
const repoName = (k: string) => REPOS.find(r => r.key === k)?.name ?? k
const csrfField = (v: View) => `<input type="hidden" name="_csrf" value="${esc(v.csrf)}">`
const hhmm = (t: number) => new Date(t).toLocaleTimeString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })
/** "Đọc /Users/…/ads/AdManager.kt" → "Đọc …/ads/AdManager.kt": a card has room for the file, not the path. */
const shortPaths = (s: string) => s.replace(/\/(?:[^\s/]+\/)+([^\s/]+\/[^\s/]+)/g, '…/$1')
/** Activity paths relative to the task's worktree or repo: "Đọc app/src/…/AdManager.kt". */
const relPaths = (s: string, t: Task) => [t.worktree, REPOS.find(r => r.key === t.repo)?.repo].reduce<string>((x, root) => root ? x.replaceAll(`${root}/`, '') : x, s)

/** Checklist lines "- [ ] …" / "- [x] …" from Claude's latest message: the task's steps. */
export function steps(text: string) {
  return [...text.matchAll(/^\s*[-*] \[( |x|X)\] (.+)$/gm)].map(m => ({ done: m[1] !== ' ', text: m[2].trim() }))
}
const STEP_LONG = 70 // about two lines in the side panel; a longer step folds
const progress = (st: { done: boolean }[]) => {
  const n = st.filter(s => s.done).length
  return `<progress class="develop-bar" value="${n}" max="${st.length}" aria-label="${n} trên ${st.length} bước xong"></progress>`
}

/** What the open turn is doing, one line: for a row in "Claude đang làm". */
function liveLine(v: View, open: Turn | undefined) {
  if (!open) return ''
  if (open.status === 'queued') return `<span class="develop-card-live is-queued">Chờ runner nhận lượt</span>`
  if (takesReply(open)) return `<span class="develop-card-live">Chờ việc chạy nền</span>`
  const last = activity(v.db, open.id, 1)[0]
  return `<span class="develop-card-live">${esc(last ? shortPaths(last.text) : open.status === 'cancel' ? 'Đang dừng' : 'Đang bắt đầu')}</span>`
}

/** A task waiting on the owner whose last turn failed (session limit, runner died, hub stopped it): the runner hands it back as
 *  "Chờ bạn" like any other, so the card and the page say it (plan §19, DEV-06). The error, or undefined. */
const failure = (v: View, t: Task) => t.status === 'awaiting' || t.status === 'review' ? failedTurn(v.db, t.id) : undefined
const FAILED = pill('bad', 'Lượt lỗi')

const DAY = 86_400_000
const DONE_SHOWN = 8 // "Xong gần đây" lists this many; the rest is one tap away (the all-tasks page)

/** A task that is closed: one muted row of the ledger (a card per finished task made the board four screens long, DEV-09).
 *  The words after the title are cells (state, repo, age, cost) so a wide lane lines them up in columns; a narrow one runs them on a line under the title.
 *  `status`: name the status in the first cell, for a list that mixes them (the all-tasks page). */
function row(v: View, t: Task, status = false) {
  const first = status ? STATUS_LABEL[t.status] : t.status === 'cancelled' ? 'Đã huỷ' : ''
  return `<li><a class="develop-row" href="/develop/task/${t.id}#latest"><span class="develop-id measured">#${t.id}</span><strong>${esc(t.title)}</strong>
    <span class="develop-row-meta"><span class="develop-row-st">${esc(first)}</span><span>${esc(repoName(t.repo))}</span><span>${esc(ago(t.updated_at, v.now))}</span><span class="develop-cost">${t.cost_usd ? usd(t.cost_usd, 2) : ''}</span></span></a></li>`
}

/** A task that is open: a row with its state on the right (the chip), what Claude said or is doing under the title, and its age. */
function card(v: View, t: Task, lane = '') {
  const bad = failure(v, t)
  const waits = t.status === 'awaiting' || t.status === 'review'
  const live = t.status === 'discussing' || t.status === 'working' ? liveLine(v, openTurn(v.db, t.id))
    : bad != null ? `<span class="develop-card-ask">${esc(cut(bad, 80))}</span>` : ''
  const last = messages(v.db, t.id).findLast(m => m.who === 'claude')
  const st = last ? steps(last.text) : []
  // what Claude last said, so the card says what it waits for and not only the title the owner gave it (DEV-15); a task
  // that fails has its error above instead
  const ask = waits && bad == null && last ? `<span class="develop-card-ask">${esc(cut(plain(last.text.replace(/\s+/g, ' ')), 150))}</span>` : ''
  // owner 2026-11-16: the board says which open task is near its context limit
  const share = !ai.features.context ? null : contextShare(t)
  const ctx = share != null && share >= CONTEXT_WARN ? pill('warn', `Context ${Math.round(share * 100)}%`) : ''
  const done = st.filter(s => s.done).length
  const late = waits && v.now - t.updated_at > DAY // the same 24 h as the alert on Hôm nay
  return `<li><a class="develop-card" href="/develop/task/${t.id}#latest">
    <span class="develop-id measured">#${t.id}</span>
    <span class="develop-card-body"><strong class="develop-card-title">${esc(t.title)}</strong>${ask}${live}
    ${done ? `<span class="develop-card-steps">${progress(st)}<span>${done}/${st.length} bước</span></span>` : ''}
    <span class="develop-card-meta"><span class="develop-repo">${esc(repoName(t.repo))}</span>${t.jira_key ? `<span class="tag">${esc(t.jira_key)}</span>` : ''}</span></span>
    <span class="develop-card-side"><span class="develop-card-pills">${STATUS_LABEL[t.status] === lane ? '' : pill(TONE[t.status], STATUS_LABEL[t.status])}${bad != null ? FAILED : ''}${ctx}</span>
      <span class="develop-card-when"><span class="develop-age${late ? ' is-late' : ''}">${esc(ago(t.updated_at, v.now))}</span>${t.cost_usd ? `<span class="develop-cost">${usd(t.cost_usd, 2)}</span>` : ''}</span></span></a></li>`
}

/** The queue: lanes are the cells of one seam, in the order of who waits on whom (the owner, then Claude, then what is done). "Claude đang làm" is a lane only
 *  while it has work (an empty one took a third of the width); the head says when Claude is idle. "Xong gần đây" is rows, the first few. */
function lanes(v: View) {
  const all = listTasks(v.db)
  const cols = COLUMNS.map(c => ({ c, xs: all.filter(t => c.statuses.includes(t.status)).filter(t => !['done', 'cancelled'].includes(t.status) || v.now - t.updated_at < 14 * DAY) }))
    .filter(x => x.c.tone !== 'run' || x.xs.length)
  return `<div class="develop-queue"><div class="seam develop-lanes develop-lanes-${cols.length}">${cols.map(({ c, xs }) => {
    const closed = c.tone === 'ok', shown = closed ? xs.slice(0, DONE_SHOWN) : xs
    const more = closed ? `<p class="develop-more"><a href="/develop/all">${xs.length > shown.length ? `Xem tất cả ${all.length} task` : 'Tất cả task, có ô tìm'}</a></p>` : ''
    return `<div class="develop-lane develop-lane-${c.tone}${xs.length ? '' : ' is-empty'}"><div class="develop-lane-head"><h3>${esc(c.title)}</h3><span class="develop-n">${xs.length}</span><p>${esc(c.note)}</p></div>
      ${xs.length ? `<ul class="develop-cards${closed ? ' develop-rows' : ''}">${shown.map(t => closed ? row(v, t) : card(v, t, c.title)).join('')}</ul>${more}` : `<p class="develop-lane-empty">${esc(c.none)}</p>${more}`}</div>`
  }).join('')}</div></div>`
}

const opt = (value: string, label: string, cur: string | null) => `<option value="${esc(value)}"${(cur ?? '') === value ? ' selected' : ''}>${esc(label)}</option>`

/** Model, thinking, ultracode, Chrome and worktree for a task's turns (architecture.md "Develop", decisions.md D15), folded under one line that says the current mode.
 *  Model, thinking and Chrome only where the AI has them (ai.features) and, for Chrome, the config names the browsers. */
// each model choice by the version it last ran as (owner 2026-11-10: "Fable" alone hides 5.1 from a later 5.2)
function modeFields(m: RunMode, v: View) {
  const seen = resolvedModels(v.db), { models, efforts } = ai.features, def = modelChoice(null, seen)
  return `<details class="develop-mode"><summary>${I_MODE}<span class="develop-mode-k">Chế độ chạy:</span> <b>${esc(modeLabel(m, seen))}</b></summary><div class="develop-mode-fields">
    ${Object.keys(models).length ? `<label><span class="label">Model</span><select name="model">${opt('', def === 'mặc định' ? 'Mặc định' : `Mặc định (${def})`, m.model)}${Object.keys(models).map(k => opt(k, modelChoice(k, seen), m.model)).join('')}</select></label>` : ''}
    ${ai.features.effort ? `<label><span class="label">Thinking</span><select name="effort">${opt('', 'Mặc định', m.effort)}${Object.entries(efforts).map(([k, l]) => opt(k, l, m.effort)).join('')}</select></label>` : '<input type="hidden" name="effort" value="">'}
    <label class="develop-check"><input type="checkbox" name="ultracode" value="1"${m.ultracode ? ' checked' : ''}><span>Ultracode<span class="develop-hint">Claude chạy workflow nhiều agent (tối đa 5) cho việc lớn. Tốn hơn nhiều.</span></span></label>
    ${chromeOn ? `<label class="develop-check"><input type="checkbox" name="chrome" value="1"${m.chrome ? ' checked' : ''}><span>Chrome<span class="develop-hint">Claude dùng Chrome đã đăng nhập của bạn (chromeBrowsers trong data/config.json), trong tab riêng. Chỉ đọc, trừ khi bạn yêu cầu.</span></span></label>` : ''}
    <input type="hidden" name="isolated" value="0"><label class="develop-check"><input type="checkbox" name="isolated" value="1"${m.isolated ? ' checked' : ''}><span>Worktree riêng<span class="develop-hint">Khi duyệt, Claude sửa trong worktree riêng của task (branch hub/task-số, tạo từ HEAD) thay vì working tree chính.</span></span></label></div></details>`
}

function newForm(v: View, preset: { title?: string; body?: string; repo?: string; jira?: string } = {}) {
  const repo = REPOS.some(r => r.key === preset.repo) ? preset.repo : REPOS[0]?.key
  return `<form class="develop-form" method="post" action="/develop/new" enctype="multipart/form-data">${csrfField(v)}
    <label class="develop-f-title"><span class="label">Tiêu đề</span><input type="text" name="title" required maxlength="200" autocomplete="off" placeholder="Việc cần làm, một dòng" value="${esc(preset.title ?? '')}"></label>
    <fieldset class="develop-f-repo"><legend class="label">Repo</legend><div class="develop-chips">${REPOS.map(r => `<label class="develop-chip"><input type="radio" name="repo" value="${esc(r.key)}"${r.key === repo ? ' checked' : ''}><span>${esc(r.name)}</span></label>`).join('')}</div></fieldset>
    <label class="develop-f-body"><span class="label">Mô tả</span><textarea name="body" maxlength="20000" placeholder="Cần gì, ở đâu, xong khi nào">${esc(preset.body ?? '')}</textarea></label>
    ${modeFields({ model: null, effort: null, ultracode: 0, chrome: 0, isolated: 0 }, v)}
    ${ai.features.images ? `<label class="develop-f-images"><span class="label">Ảnh</span><input type="file" name="images" accept="image/*" multiple data-max="${MAX_IMAGES}"></label>` : ''}
    ${preset.jira ? `<input type="hidden" name="jira" value="${esc(preset.jira)}">` : ''}
    <div class="develop-f-foot"><label class="develop-check"><input type="checkbox" name="start" value="1"${preset.jira || preset.body || preset.title ? '' : ' checked'}><span>Gửi cho Claude trao đổi ngay<span class="develop-hint">Bỏ chọn để lưu task và bắt đầu sau.</span></span></label>
    <button type="submit">Tạo task</button></div></form>${pasteScript}`
}

/** Side panel of /develop/new: what happens to a task once it exists. */
const howItRuns = () => section('Sau khi tạo', `<ol class="develop-how">
    <li><b>Claude trao đổi, phân tích, báo cáo.</b><span>Dùng mọi tool (Databuckets, Firebase, chạy lệnh…), không sửa file trong repo.</span></li>
    <li><b>Bạn bấm “Duyệt và làm”.</b><span>Claude sửa thẳng trong working tree chính của repo, không push, chỉ commit khi bạn bảo. Chọn “Worktree riêng” thì Claude làm trong worktree của task, không commit.</span></li>
    <li><b>Bạn xem thay đổi.</b><span>Hệ thống liệt kê file lượt đó sửa. Task chuyển sang “Chờ bạn xem”.</span></li></ol>`, '', '', { cls: 'develop-how-panel' })

const ACTS_SHOWN = 3
function liveSection(v: View, t: Task, open: Turn) {
  const acts = activity(v.db, open.id)
  const queued = open.status === 'queued'
  const bg = takesReply(open)
  const title = queued ? 'Đang chờ runner' : open.status === 'cancel' ? 'Đang dừng lượt này' : bg ? 'Claude đang chờ việc chạy nền' : `Claude đang ${open.kind === 'execute' ? 'làm' : 'trao đổi'}`
  const since = queued ? `xếp hàng ${ago(open.created_at, v.now)}` : `bắt đầu ${ago(open.started_at ?? open.created_at, v.now)}`
  // while a job runs in the background, stopping the turn stops the job too (task #5 lost its analysis that way)
  const stop = `<form method="post" action="/develop/task/${t.id}/cancel">${csrfField(v)}<button type="submit" class="danger">${bg ? 'Dừng cả việc chạy nền' : 'Dừng lượt này'}</button></form>`
  // the last few lines are what is happening; the earlier ones fold (twelve lines pushed the thread below the screen, DEV-03)
  const list = (xs: typeof acts, now = false) => `<ol class="develop-acts${now ? ' develop-acts-now' : ''}">${xs.map(a => `<li><time>${esc(hhmm(a.at))}</time><span>${esc(relPaths(a.text, t))}</span></li>`).join('')}</ol>`
  const older = acts.length > ACTS_SHOWN + 1 ? acts.slice(0, -ACTS_SHOWN) : []
  const body = acts.length
    ? `${older.length ? `<details class="develop-acts-more" data-fold="acts"><summary>${older.length} thao tác trước đó</summary>${list(older)}</details>` : ''}${list(older.length ? acts.slice(-ACTS_SHOWN) : acts, true)}`
    : empty(queued ? 'Runner sẽ nhận lượt này trong vài giây (nếu service runner đang chạy).' : 'Chưa có thao tác nào.')
  const hint = bg ? 'Workflow hay lệnh nền của Claude vẫn đang chạy, xong thì Claude tự báo kết quả. Muốn nói thêm thì gửi ở ô dưới, không cần dừng.'
    : 'Muốn nói thêm thì gửi ở ô dưới, không cần dừng: Claude đọc ngay sau bước đang chạy.'
  return section(title, `${body}<p class="develop-hint">${hint}</p>`, since, 'live', { act: stop, cls: `develop-live${queued ? ' is-queued' : ''}` })
}

function message(m: Message, now: number, files: DevFile[] = [], last = false) {
  const id = last ? ' id="latest"' : '' // links to a task end in #latest: the page opens on the newest message
  if (m.who === 'system') return `<div class="develop-sys"${id} data-id="${m.id}"><span class="develop-sys-who">Hệ thống</span><time>${esc(ago(m.at, now))}</time><p${m.text.includes('\n') ? ' class="develop-sys-pre"' : ''}>${esc(m.text)}</p></div>`
  // .msg keeps white-space: pre-wrap, so nothing between its tags but the text. Claude writes Markdown; the owner's
  // text stays as typed
  const imgs = files.length ? `<div class="develop-imgs">${files.map((f, i) => `<a href="/develop/file/${f.id}" target="_blank" rel="noopener"><img src="/develop/file/${f.id}" alt="Ảnh ${i + 1}" loading="lazy"></a>`).join('')}</div>` : ''
  return `<div class="msg${m.who === 'owner' ? ' me' : ''}"${id} data-id="${m.id}"><div class="who"><span>${m.who === 'owner' ? 'Bạn' : 'Claude'}</span><time>${esc(ago(m.at, now))}</time></div>${m.who === 'owner' ? esc(m.text) : md(m.text)}${imgs}</div>`
}

// 20px line icons for the composer, drawn for this hub (stroke = currentColor)
const svg = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`
const I_CLIP = svg('<path d="m20 11.5-8 8a5 5 0 0 1-7.1-7.1l8.6-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.6 1.6 0 0 1-2.3-2.3l7.9-7.9"/>')
const I_SEND = svg('<path d="M4 11.6 20 4l-7.6 16-2.1-6.3z"/><path d="M10.3 13.7 20 4"/>')
const I_OK = svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>')
const I_MODE = `<span class="develop-mode-icon">${svg('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>')}</span>`

/** What sits under the reply box while a turn is open or stopping: what happens to a message now. In `reply` there is none:
 *  the two buttons say what they do, and "Duyệt và làm" explains itself where it is pressed (DEV-04, DEV-08). */
function composeNote(_t: Task, state: ComposeState) {
  if (state === 'reply' || state === 'cancel') return ''
  const now = state === 'waiting' ? 'Claude đọc tin ngay, việc chạy nền vẫn chạy tiếp.' : state === 'queued' ? 'Tin này đi cùng lượt sắp chạy.' : 'Claude đọc tin ngay sau bước đang chạy, không cần dừng.'
  return `<p class="develop-hint">${now} "Duyệt và làm" và đổi chế độ chạy mở lại khi lượt này xong.</p>`
}
const placeholder = (state: ComposeState) => `${state === 'reply' ? 'Trả lời Claude' : 'Nói thêm với Claude'}${ai.features.commands ? ', / để chạy lệnh hay skill' : ''}`

/** The reply box at the foot of the thread: it stays on screen while the thread scrolls (owner 2026-11-09). The text
 *  grows with what is typed; images, the run mode and the two buttons sit on one bar under it. One form for every
 *  state, so chat.js only flips `data-state` as the turn moves on (the run mode and "Duyệt và làm" show only in
 *  `reply`); hidden while a turn is stopping, absent once the task is closed. "Duyệt và làm" lets Claude edit files, so it
 *  is not a button beside Send: it opens a line saying what will happen, with the button in it (DEV-08, no script). */
function composer(v: View, t: Task, state: ComposeState) {
  if (state === 'closed') return `<div class="develop-compose-off" id="compose-off"><p class="develop-hint">Task đã đóng.</p>
    <form method="post" action="/develop/task/${t.id}/status">${csrfField(v)}<button type="submit" name="to" value="awaiting" class="ghost">Mở lại để trao đổi tiếp</button></form></div>`
  const off = `<p class="develop-hint develop-compose-off" id="compose-off"${state === 'cancel' ? '' : ' hidden'}>Đang dừng lượt này. Ô trả lời mở lại khi dừng xong.</p>`
  return `${off}<form class="develop-compose" method="post" action="/develop/task/${t.id}/send" enctype="multipart/form-data" data-state="${state}"${state === 'cancel' ? ' hidden' : ''}>${csrfField(v)}
    <button type="button" class="develop-newmsg" id="newmsg" hidden>Tin mới bên dưới</button>
    <div class="develop-compose-box"><div class="develop-compose-preview" id="compose-preview"></div>
      ${ai.features.commands ? '<ul class="develop-cmds" id="compose-cmds" role="listbox" aria-label="Lệnh và skill" hidden></ul><p class="develop-sr" id="compose-cmds-n" aria-live="polite"></p>' : ''}
      <textarea id="compose-text" name="text" maxlength="20000" rows="2" aria-label="Trả lời Claude" placeholder="${placeholder(state)}" data-base="${placeholder(state)}"${ai.features.commands ? ' aria-autocomplete="list" aria-controls="compose-cmds" aria-expanded="false"' : ''}></textarea>
      <div class="develop-compose-bar">
        ${ai.features.images ? `<label class="develop-attach-btn" title="Đính kèm ảnh">${I_CLIP}<span>Ảnh</span><input type="file" name="images" accept="image/*" multiple data-max="${MAX_IMAGES}" data-preview="compose-preview" data-hint="compose-text"></label>` : ''}
        ${modeFields(t, v)}
        <div class="develop-compose-btns"><details class="develop-confirm"><summary>${I_OK}Duyệt và làm</summary><div class="develop-confirm-body">
          <p>Claude sẽ <b>sửa file</b> ${esc(repoName(t.repo))}: thẳng trong working tree chính, hoặc trong worktree riêng nếu bạn bật “Worktree riêng” ở Chế độ chạy. Chạy build hay test khi cần. Không push, chỉ commit khi bạn bảo.</p>
          <button type="submit" name="mode" value="execute">${I_OK}Duyệt và làm</button></div></details>
        <button type="submit" name="mode" value="discuss">${I_SEND}Gửi trao đổi</button></div>
      </div></div><p class="develop-compose-err" id="compose-err" role="status"></p></form>
    <div class="develop-compose-note" id="compose-note">${composeNote(t, state)}</div>`
}

/** "Claude is typing" at the foot of the thread while a turn is open: what it is doing right now. */
function typing(v: View, open: Turn | undefined, state: ComposeState) {
  if (!open || state === 'closed') return ''
  const last = activity(v.db, open.id, 1)[0]
  const text = state === 'queued' ? 'Đang chờ runner nhận lượt' : state === 'cancel' ? 'Đang dừng'
    : state === 'waiting' ? 'Đang chờ việc chạy nền, xong sẽ báo ở đây' : last ? shortPaths(last.text) : 'Đang bắt đầu'
  const act = state === 'live' && !!last // a tool line ("$ git status") reads as code
  // Stop where the owner is looking: the panel with the same button is at the top of the page (DEV-03)
  const stop = state === 'cancel' ? '' : `<form method="post" action="/develop/task/${open.task_id}/cancel" class="develop-typing-stop">${csrfField(v)}<button type="submit" class="danger">${state === 'waiting' ? 'Dừng cả việc chạy nền' : 'Dừng'}</button></form>`
  return `<div class="msg develop-typing" id="typing"><div class="who"><span>Claude</span>${stop}</div><p role="status"><span class="develop-dots" aria-hidden="true"><i></i><i></i><i></i></span><span${act ? ' class="develop-typing-act"' : ''}>${esc(text)}</span></p></div>`
}

/** The session's context in the Trạng thái panel (plan §12): tokens in it of the model's size, a bar that warns from
 *  CONTEXT_WARN, and Compact (it sends "/compact" like the reply box would). */
function contextBlock(v: View, t: Task, open: Turn | undefined) {
  if (!ai.features.context) return ''
  const share = contextShare(t), closed = t.status === 'done' || t.status === 'cancelled'
  const compacted = compactedSince(t)
  const pct = share == null ? '' : `${Math.round(share * 100)}%`
  const figure = compacted ? `<span>Vừa compact${t.context_used ? `, trước đó ${esc(kTokens(t.context_used))}` : ''}</span>`
    : t.context_used == null ? '<span class="develop-hint">có số sau câu trả lời đầu tiên</span>'
    : `<span class="develop-ctx-n">${esc(kTokens(t.context_used))}${t.context_window ? ` / ${esc(kTokens(t.context_window))}, ${pct}` : ''}</span>`
  const warn = share != null && share >= CONTEXT_WARN
  const btn = ai.features.compact && t.session_started && !closed
    ? `<form method="post" action="/develop/task/${t.id}/send" class="develop-ctx-form">${csrfField(v)}<input type="hidden" name="mode" value="discuss"><input type="hidden" name="text" value="/compact"><button type="submit" class="ghost"${open ? ' disabled' : ''}>Compact</button></form>` : ''
  return `<div class="develop-ctx"><div class="develop-ctx-head"><span class="label">Context</span>${figure}${btn}</div>
    ${share != null ? `<progress class="develop-bar${warn ? ' develop-bar-warn' : ''}" value="${t.context_used}" max="${t.context_window}" aria-label="Context đã dùng ${pct}"></progress>` : ''}
    ${warn ? '<p class="develop-hint">Gần đầy: Claude tự compact ở khoảng 83%. Compact ngay, hoặc gõ <code>/compact</code> kèm điều cần giữ.</p>' : ''}
    ${btn && open ? '<p class="develop-hint">Compact được khi lượt đang chạy xong.</p>' : ''}</div>`
}

/** A panel that is one line on a phone and opens on a tap (a plain details, no script); from 60rem the CSS shows it whole
 *  whatever `open` says. `line` (trusted HTML) is what the folded line carries; chat.js keeps it open when it swaps the panel
 *  (data-fold). The body is a div of its own so the panel's spacing holds inside the details. */
function fold(title: string, line: string, note: string, body: string, id: string, cls: string) {
  return `<section class="panel develop-foldable ${cls}" id="${id}"><details class="develop-fold" data-fold="${id}"><summary class="panel-head"><h2>${esc(title)}</h2>${line}${note ? `<p class="note">${esc(note)}</p>` : ''}</summary><div class="develop-fold-body">${body}</div></details></section>`
}

/** The task page's pieces, for the page and for /live (chat.js swaps them in as they change). */
function parts(v: View, t: Task) {
  const msgs = messages(v.db, t.id), ts = turns(v.db, t.id), open = openTurn(v.db, t.id), state = composeState(t, open)
  const lastModel = [...ts].reverse().find(x => x.model_used)?.model_used ?? null // what claude really ran last
  const lastClaude = [...msgs].reverse().find(m => m.who === 'claude')
  const st = lastClaude ? steps(lastClaude.text) : []
  const closed = t.status === 'done' || t.status === 'cancelled'

  const files = taskFiles(v.db, t.id)
  // a worktree left from before the task moved to the main tree (decisions.md D15) is not where its work is: not shown
  const wt = t.isolated && t.worktree ? `<div class="develop-wt"><h3>Worktree</h3>
      <div><span class="label">Branch</span><span class="tag">${esc(t.branch)}</span></div>
      <div><span class="label">Xem diff</span><code class="develop-cmd">git -C ${esc(t.worktree)} diff</code></div>
      <div><span class="label">Dọn khi xong, chạy từ repo chính</span><code class="develop-cmd">git worktree remove ${esc(t.worktree)}</code></div></div>` : ''
  const dis = open ? ' disabled' : ''
  const close = `<form method="post" action="/develop/task/${t.id}/status" class="develop-status-form">${csrfField(v)}<div class="inline">${closed
    ? `<button type="submit" name="to" value="awaiting" class="ghost"${dis}>Mở lại</button>`
    : `<button type="submit" name="to" value="done" class="ghost"${dis}>Đánh dấu xong</button><button type="submit" name="to" value="cancelled" class="danger"${dis}>Huỷ task</button>`}</div>
    ${open ? '<p class="develop-hint">Dừng lượt đang chạy trước khi đổi trạng thái.</p>' : ''}</form>`
  // after an approved turn: build what it changed and install it (plan §18); the build page holds the device and the log
  const app = ENABLED.has('build') && (t.status === 'review' || t.status === 'done') && !open ? APPS.find(a => a.key === t.repo && a.repo && a.gradle) : undefined
  const buildRow = app ? `<div class="develop-build">${buildForm(v, app, t.id)}</div>` : ''
  const bad = failure(v, t)
  const share = ai.features.context ? contextShare(t) : null
  // the folded line on a phone: where the task stands, what it cost, how full its context is (DEV-02)
  const line = `<span class="develop-sum-line"><span class="develop-sr">Trạng thái: </span>${pill(TONE[t.status], STATUS_LABEL[t.status])}${bad != null ? FAILED : ''}<b>#${t.id}</b><span>${usd(t.cost_usd, 2)}</span>${share != null ? `<span class="${share >= CONTEXT_WARN ? 'warn-t' : 'muted'}">Context ${Math.round(share * 100)}%</span>` : ''}</span>`
  const sum = fold('Trạng thái', line, '', `<div class="develop-sum-top">${pill(TONE[t.status], STATUS_LABEL[t.status])}${bad != null ? FAILED : ''}<span class="develop-hint">cập nhật ${esc(ago(t.updated_at, v.now))}</span></div>
    ${bad != null ? `<p class="develop-hint">Lượt gần nhất lỗi: ${esc(cut(bad, 200))}. Gửi một tin để thử lại.</p>` : ''}
    <div class="develop-figs"><div><span class="label">Chi phí</span><span class="big">${usd(t.cost_usd, 2)}</span></div><div><span class="label">Lượt Claude</span><span class="big">${ts.length}</span></div></div>
    ${contextBlock(v, t, open)}
    ${usageLine(v.slot('usage'), v.now)}
    <dl class="kv"><div><dt>Repo</dt><dd>${esc(repoName(t.repo))}</dd></div><div><dt>Chế độ</dt><dd>${esc(modeLabel(t, resolvedModels(v.db)))}</dd></div>${lastModel ? `<div><dt>Model lượt gần nhất</dt><dd title="${esc(lastModel)}">${esc(modelName(lastModel))}</dd></div>` : ''}${t.jira_key ? `<div><dt>Jira</dt><dd><span class="tag">${esc(t.jira_key)}</span></dd></div>` : ''}
    <div><dt>Tạo</dt><dd>${esc(ago(t.created_at, v.now))}</dd></div></dl>${buildRow}${wt}${close}`, 'status', 'develop-sum')

  const done = st.filter(s => s.done).length
  // the text is Markdown as Claude wrote it (inline() escapes). A long step shows two lines and opens on a tap: the panel
  // stays short on a phone and the whole step is still there
  const stepText = (s: { text: string }) => s.text.length > STEP_LONG ? `<details class="develop-step"><summary>${inline(s.text)}</summary></details>` : `<span>${inline(s.text)}</span>`
  const stepsPanel = st.length ? fold('Các bước', '', `${done}/${st.length} xong`, `${progress(st)}<p class="develop-hint">Theo tin mới nhất của Claude.</p><ul class="develop-checks">${st.map(s => `<li${s.done ? ' class="develop-check-done"' : ''}><span class="develop-box" role="img" aria-label="${s.done ? 'Xong' : 'Chưa xong'}"></span>${stepText(s)}</li>`).join('')}</ul>`,
    'steps', 'develop-steps') : ''

  // #latest is the newest message that is not the hub's own note: a diff or a compact notice follows nearly every turn, and a
  // link to the task has to land on what Claude said (DEV-01); a thread of notes only still ends on its last line
  const latest = msgs.findLastIndex(m => m.who !== 'system'), at = latest < 0 ? msgs.length - 1 : latest
  const msg = (m: (typeof msgs)[number], i: number) => message(m, v.now, files.filter(f => f.message_id === m.id), i === at)
  return { t, msgs, msg, open, state, sum, stepsPanel, live: open ? liveSection(v, t, open) : '', typing: typing(v, open, state) }
}

// /live's cursor: the highest id (messages are ordered by time, and a row can be written with an earlier time)
const lastId = (msgs: { id: number }[]) => msgs.reduce((m, x) => Math.max(m, x.id), 0)
const hash = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 10)
const versions = (p: ReturnType<typeof parts>) => ({ typing: hash(p.typing), live: hash(p.live), status: hash(p.sum), steps: hash(p.stepsPanel) })

function taskPage(v: View, t: Task) {
  const p = parts(v, t)
  // role=log: a screen reader reads new messages out as chat.js adds them; data-v-*: what the panels are, for /live
  const v0 = versions(p)
  const thread = section('Trao đổi', `${p.state === 'closed' ? '' : '<a class="develop-skip" href="#compose-text">Tới ô trả lời</a>'}<div class="develop-msgs" role="log" data-task="${t.id}" data-after="${lastId(p.msgs)}" data-v-typing="${v0.typing}" data-v-live="${v0.live}" data-v-status="${v0.status}" data-v-steps="${v0.steps}">${p.msgs.map(p.msg).join('') || empty('Chưa có tin nào.')}</div>${p.typing}${composer(v, t, p.state)}${pasteScript}${chatScript}`,
    p.msgs.length ? `${p.msgs.length} tin` : '', 'thread', { cls: 'develop-thread' })
  // two wrappers: main and side columns from 60rem; below that they dissolve (display: contents) and `order` sets the phone sequence
  return board(`<div class="develop-task"><div class="develop-task-main">${p.live}${thread}</div><div class="develop-task-side">${p.sum}${p.stepsPanel}</div></div>`)
}

/** "Tìm" without caring for tone marks or case: "chi phi" finds "Chi phí" (the owner types on a phone keyboard). */
const plainText = (x: string) => x.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase()

/** Every task, newest first, with a search box (S6): the board lists only the last 14 days of finished work, and an older task had no way back. */
function allPage(v: View, q: string) {
  const all = listTasks(v.db), needle = plainText(q.replace(/^#/, '').trim())
  const hit = needle ? all.filter(t => String(t.id) === needle || plainText(`${t.title} ${t.jira_key ?? ''}`).includes(needle)) : all
  const form = `<form class="develop-search" method="get" action="/develop/all" role="search"><label class="develop-sr" for="q">Tìm task</label>
    <input type="text" id="q" name="q" inputmode="search" value="${esc(q)}" placeholder="Số task hay chữ trong tiêu đề" autocomplete="off" enterkeyhint="search"><button type="submit">Tìm</button></form>`
  const list = hit.length ? `<ul class="develop-cards develop-rows develop-rows-all">${hit.map(t => row(v, t, true)).join('')}</ul>` : empty(needle ? `Không có task nào khớp “${cut(q, 40)}”.` : 'Chưa có task nào.')
  return board(section('Tất cả task', `${form}${list}`, needle ? `${hit.length} trên ${all.length} task` : `${all.length} task`, '', { span: 'all', cls: 'develop-all', act: '<a href="/develop">Về bảng task</a>' }))
}

function intParam(req: Req) { const id = Number(req.params.id); return Number.isInteger(id) && id > 0 ? id : null }

/** First turn of a task. Its session has seen nothing yet, so every image attached so far goes with it. */
function startDiscussion(v: View, id: number) {
  const t = getTask(v.db, id)!
  queueTurn(v.db, id, 'discuss', firstDiscussPrompt(t), allFiles(v, id))
}
const allFiles = (v: View, taskId: number) => taskFiles(v.db, taskId).map(f => f.id)

/** Stores a message's images (architecture.md "Develop"); what is not a usable image leaves a note in the thread. */
/** Images first (sips takes seconds), then the message and its images in one synchronous step, so a /live poll never
 *  sees the bubble without them (review 2026-11-09). Returns the image ids. */
async function postWithImages(v: View, taskId: number, uploads: Upload[], add: () => number) {
  const { ids, skipped } = await saveImages(v.db, taskId, 0, uploads)
  const mid = add()
  if (ids.length) v.db.prepare(`update develop_files set message_id = ? where id in (${ids.map(() => '?').join(', ')})`).run(mid, ...ids)
  if (skipped) addMessage(v.db, taskId, 'system', `Bỏ qua ${skipped} file: ${SKIP_NOTE}`)
  return ids
}
async function attach(v: View, taskId: number, messageId: number, uploads: Upload[]) {
  const { ids, skipped } = await saveImages(v.db, taskId, messageId, uploads)
  if (skipped) addMessage(v.db, taskId, 'system', `Bỏ qua ${skipped} file: ${SKIP_NOTE}`)
  return ids
}
// paste and drop for the image fields (paste.js). The hash in the URL lets the browser keep it until the file changes
const PASTE = readFileSync(join(import.meta.dirname, 'paste.js'))
const pasteScript = `<script src="/develop/paste.js?v=${createHash('sha256').update(PASTE).digest('hex').slice(0, 12)}" defer></script>`
// the task page as a chat (owner 2026-11-09): Enter sends, the thread updates itself. Loaded after paste.js
const CHAT = readFileSync(join(import.meta.dirname, 'chat.js'))
const chatScript = `<script src="/develop/chat.js?v=${createHash('sha256').update(CHAT).digest('hex').slice(0, 12)}" defer></script>`

// without sips (not macOS) an image is kept as it came: no HEIC, and small enough for the AI as it is (store.ts storable)
const SKIP_NOTE = HAS_SIPS ? `chỉ nhận ảnh PNG, JPEG, WebP, GIF, HEIC, tối đa 10 MB mỗi ảnh và ${MAX_IMAGES} ảnh mỗi tin.`
  : `chỉ nhận ảnh PNG, JPEG, WebP, GIF, tối đa 3,5 MB mỗi ảnh và ${MAX_IMAGES} ảnh mỗi tin (máy chạy hub không có sips để đổi định dạng hay thu nhỏ ảnh).`
const usable = (u: Upload) => storable(u.data)
/** The images of a form, or none when the AI cannot take images. */
const imagesOf = (req: Req) => ai.features.images ? req.files.filter(f => f.field === 'images') : []

// the form and what follows it are one sheet (a seam), not two panels
const newPage = (form: string, note = '') =>
  board(`<div class="seam develop-new-sheet">${section('Nội dung task', form, note, '', { cls: 'develop-new develop-new-page' })}${howItRuns()}</div>`)

// Scoped styles (docs/ui.md): every selector starts with .develop-, tokens only, mobile first.
const CSS = String.raw`
/* The queue shows who waits on whom: the lane that waits on the owner has an amber edge (a person), Claude's own work is plain with its trace in cool,
   what is done is muted. The lanes are cells of one seam and the tasks are hairline-divided rows: no card in a lane, no lane in a panel. */
.develop-top { align-items: center }
.develop-top p { margin: 0; color: var(--ink-2); font-size: var(--text-md) }
.develop-queue { grid-column: 1 / -1; container-type: inline-size; min-width: 0 }
.develop-lanes { grid-template-columns: minmax(0, 1fr) }
.develop-lane { container-type: inline-size; display: grid; gap: var(--space-xs); align-content: start }
/* the amber edge says someone waits: with nothing in the lane there is no edge */
.develop-lane-warn:not(.is-empty) { background: color-mix(in oklab, var(--accent) 9%, var(--paper-2)); box-shadow: inset 2px 0 0 var(--accent) }
/* the sticky composer covers the bottom of the page: a link or button reached by Tab scrolls clear of it (WCAG 2.4.11). A rule on the root, so it names the module's own class */
html:has(.develop-compose) { scroll-padding-bottom: 12rem }
/* but not while typing in it: the caret sits inside that 12rem whatever the scroll (the box is sticky), so Chrome scrolled
   ~100 px down per key to "reveal" it until the page hit the foot, pulling the owner off what they were reading (2026-12-11) */
html:has(.develop-compose:focus-within) { scroll-padding-bottom: 0 }
@media (pointer: coarse) { .develop-check { min-height: 44px } }
/* a wide queue: the owner's lane on the left, Claude's work over what is done on the right (or the two lanes side by side) */
@container (min-width: 64rem) {
  .develop-lanes { grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr) }
  .develop-lanes-3 > :first-child { grid-row: span 2 }
}
.develop-lane-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-3xs) var(--space-xs); min-width: 0; padding-bottom: var(--space-xs); border-bottom: 1px solid var(--rule-2) }
.develop-lane-head h3 { font-size: var(--text-md); margin: 0 }
/* who holds the ball: amber is the owner, cool blue is Claude at work, the finished lane stays quiet */
.develop-lane-warn .develop-lane-head h3 { color: var(--accent) }
.develop-lane-run .develop-lane-head h3 { color: var(--cool) }
.develop-lane-head p { flex: 1 1 12rem; min-width: 0; color: var(--muted); font-size: var(--text-sm) }
.develop-n { color: var(--muted); font-size: var(--text-sm); font-variant-numeric: tabular-nums }
.develop-lane-empty { margin: 0; padding: var(--space-xs) 0; color: var(--muted); font-size: var(--text-sm) }
.develop-more { margin: 0; padding-top: var(--space-xs); border-top: 1px solid var(--rule); font-size: var(--text-sm) }
.develop-more a { display: inline-flex; align-items: center; min-height: 32px; font-weight: 500 }
@media (pointer: coarse) { .develop-more a { min-height: 44px } }

.develop-cards { list-style: none; margin: 0; padding: 0; display: grid }
.develop-cards > li { min-width: 0; border-top: 1px solid var(--rule) }
.develop-cards > li:first-child { border-top: 0 }
.develop-card, .develop-row { display: grid; grid-template-columns: 3rem minmax(0, 1fr); column-gap: var(--space-sm); align-items: baseline; color: var(--ink); text-decoration: none }
.develop-card:focus-visible, .develop-row:focus-visible { outline-offset: -2px }
@media (hover: hover) { :is(.develop-card, .develop-row):hover :is(.develop-card-title, strong) { text-decoration: underline; text-decoration-color: var(--accent); text-decoration-thickness: 1.5px; text-underline-offset: 3px } }
.develop-id { color: var(--cool); font-size: var(--text-xs) }

/* a task that is open */
.develop-card { row-gap: var(--space-xs); padding: var(--space-sm) 0 }
.develop-card-body { display: grid; gap: var(--space-2xs); min-width: 0; align-content: start }
.develop-card-title { font-weight: 500; line-height: 1.35; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden }
/* what Claude last said: two lines under the title */
.develop-card-ask { color: var(--ink-2); font-size: var(--text-sm); line-height: 1.45; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden }
/* what Claude is doing: a trace, so the mono face and the instrument's colour */
.develop-card-live { color: var(--cool); font: 400 var(--text-xs)/1.5 var(--mono); overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden }
.develop-card-live.is-queued { color: var(--muted) }
.develop-card-steps { display: grid; grid-template-columns: minmax(0, 12rem) auto; justify-content: start; align-items: center; gap: var(--space-sm); font-size: var(--text-xs); color: var(--muted); font-variant-numeric: tabular-nums }
.develop-card-meta { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2xs) var(--space-xs); font-size: var(--text-sm); color: var(--muted) }
.develop-repo { font-weight: 500; color: var(--ink-2) }
.develop-card-side { grid-column: 2; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2xs) var(--space-sm) }
.develop-card-pills { display: flex; flex-wrap: wrap; gap: var(--space-2xs); min-width: 0 }
.develop-card-when { display: inline-flex; flex-wrap: wrap; gap: var(--space-2xs) var(--space-sm); font-size: var(--text-sm); white-space: nowrap; font-variant-numeric: tabular-nums }
.develop-age { color: var(--muted) }
.develop-age.is-late { color: var(--warn); font-weight: 500 }
.develop-cost { color: var(--ink-2); font-variant-numeric: tabular-nums }
@container (min-width: 36rem) {
  .develop-card { grid-template-columns: 3rem minmax(0, 1fr) 11rem }
  .develop-card-side { grid-column: 3; grid-row: 1; flex-direction: column; align-items: flex-end; justify-content: flex-start; align-self: start }
  .develop-card-pills { justify-content: flex-end }
}

/* a task that is done: one muted row, cells in columns where the lane is wide, a line of words under the title where it is not */
.develop-row { row-gap: var(--space-3xs); padding: var(--space-xs) 0; color: var(--ink-2); min-height: 3rem }
.develop-row strong { font-weight: 400; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.develop-row-meta { grid-column: 2; display: flex; flex-wrap: wrap; gap: 0 var(--space-sm); min-width: 0; color: var(--muted); font-size: var(--text-sm) }
.develop-row-meta > :empty { display: none }
@container (min-width: 40rem) {
  .develop-row { grid-template-columns: 3rem minmax(0, 1fr) 5.5rem 6.5rem 5.5rem; align-items: center }
  .develop-rows:has(.develop-row-st:not(:empty)) .develop-row { grid-template-columns: 3rem minmax(0, 1fr) 5rem 5.5rem 6.5rem 5.5rem }
  .develop-row-meta { display: contents }
  .develop-row-meta > :empty { display: block }
  .develop-rows:not(:has(.develop-row-st:not(:empty))) .develop-row-st { display: none }
  .develop-row-meta > * { white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
  .develop-row-meta > :last-child { text-align: right }
}

/* the all-tasks page */
.develop-search { display: flex; gap: var(--space-xs) }
.develop-search input { flex: 1 1 auto; min-width: 0 }
.develop-all { max-width: 80rem; container-type: inline-size }

.develop-bar { appearance: none; -webkit-appearance: none; display: block; width: 100%; height: 6px; border: 0; border-radius: var(--radius-xs); background: var(--paper-3); overflow: hidden; color: var(--cool) }
.develop-bar::-webkit-progress-bar { background: var(--paper-3); border-radius: var(--radius-xs) }
.develop-bar::-webkit-progress-value { background: var(--cool); border-radius: var(--radius-xs) }
.develop-bar::-moz-progress-bar { background: var(--cool); border-radius: var(--radius-xs) }
.develop-card .develop-bar, .develop-card .develop-bar::-webkit-progress-bar { background: var(--rule) }

/* the new-task page: the form and what follows it are one sheet; side by side from 60rem */
.develop-new { container-type: inline-size }
.develop-new-sheet { grid-column: 1 / -1; grid-template-columns: minmax(0, 1fr) }
@media (min-width: 60rem) { .develop-new-sheet { grid-template-columns: minmax(0, 1fr) minmax(18rem, 24rem) } }
.develop-form { gap: var(--space-md) }
.develop-form > label, .develop-f-repo { display: grid; gap: var(--space-xs); min-width: 0 }
.develop-f-repo { border: 0; margin: 0; padding: 0 }
.develop-f-repo legend { padding: 0; margin-bottom: var(--space-xs) }
.develop-chips { display: flex; flex-wrap: wrap; gap: var(--space-xs) }
.develop-chip { position: relative; display: inline-flex }
.develop-chip input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer }
/* the repo is a choice, not a status: an outline control, the chosen one amber (the owner's own pick) */
.develop-chip span { display: inline-flex; align-items: center; min-height: var(--control-h); padding: 0 var(--space-md); border-radius: var(--radius-inner); box-shadow: inset 0 0 0 1px var(--control);
  font-size: var(--text-sm); font-weight: 500; color: var(--ink-2); white-space: nowrap; transition: background-color var(--dur-micro) var(--ease-out) }
@media (hover: hover) { .develop-chip:hover span { background: var(--paper-3) } }
.develop-chip input:checked + span { background: var(--accent-soft); color: var(--ink); box-shadow: inset 0 0 0 1px var(--accent) }
.develop-chip input:focus-visible + span { outline: 2px solid var(--focus); outline-offset: 2px }
@media (pointer: coarse) { .develop-chip span { min-height: 44px } }
.develop-f-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-md) }
.develop-check { display: flex; align-items: flex-start; gap: var(--space-sm); cursor: pointer; min-width: 0; flex: 1 1 16rem }
.develop-check input { margin-top: var(--space-3xs); flex-shrink: 0 }
.develop-check > span { display: grid; gap: var(--space-3xs) }
.develop-hint { color: var(--muted); font-size: var(--text-sm); font-weight: 400 }
/* run mode: one folded line; open, model and thinking side by side, the ultracode and Chrome boxes under them */
.develop-mode { min-width: 0 }
.develop-mode summary b { color: var(--ink); font-weight: 600 }
.develop-mode-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: var(--space-sm) }
.develop-mode-fields > label:not(.develop-check) { display: grid; gap: var(--space-xs); min-width: 0 }
.develop-mode-fields > .develop-check { grid-column: 1 / -1 }
/* images: a file picker (camera or gallery on a phone), thumbnails under the message that open the stored copy */
.develop-f-images { display: grid; gap: var(--space-xs); min-width: 0 }
.develop-f-images input { font: inherit; font-size: var(--text-sm); color: var(--ink-2); max-width: 100% }
/* the browser's own "Choose files" button, drawn like the hub's ghost button */
.develop-f-images input::file-selector-button { font: inherit; font-weight: 500; min-height: 36px; margin-right: var(--space-sm); padding: 0 var(--space-md); border: 0; border-radius: var(--radius-inner);
  background: var(--raised); color: var(--ink); box-shadow: inset 0 0 0 1px var(--control); cursor: pointer }
@media (pointer: coarse) { .develop-f-images input::file-selector-button { min-height: 44px } }
.develop-imgs { display: flex; flex-wrap: wrap; gap: var(--space-2xs); margin-top: var(--space-xs) }
.develop-imgs img { display: block; width: 6.5rem; height: 6.5rem; object-fit: cover; border-radius: var(--radius-inner) }
/* images pasted, dropped or picked, before sending (paste.js): each thumbnail is a button that takes it out */
.develop-paste { display: grid; gap: var(--space-2xs) }
.develop-paste .develop-imgs[hidden] { display: none }
.develop-paste .develop-imgs { margin-top: 0 }
.develop-paste-img { min-height: 0; padding: 0; background: none; border: 0; border-radius: var(--radius-inner) }
@media (hover: hover) { .develop-paste-img:hover { background: none; opacity: 0.8 } }
.develop-paste-img img { width: 4.5rem; height: 4.5rem }
@container (min-width: 40rem) {
  .develop-form { grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr); grid-template-areas: "title body" "repo body" "mode body" "imgs body" "foot foot"; column-gap: var(--space-lg) }
  .develop-f-images { grid-area: imgs }
  .develop-f-title { grid-area: title } .develop-f-repo { grid-area: repo } .develop-f-foot { grid-area: foot } .develop-form > .develop-mode { grid-area: mode }
  .develop-f-body { grid-area: body; grid-template-rows: auto minmax(7rem, 1fr) }
  .develop-f-body textarea { height: 100% }
}
/* what follows a new task: three steps, numbered in the mono face */
.develop-how { list-style: none; margin: 0; padding: 0; display: grid; counter-reset: develop-how }
.develop-how > li { counter-increment: develop-how; display: grid; grid-template-columns: 1.5rem minmax(0, 1fr); column-gap: var(--space-xs); row-gap: var(--space-3xs);
  padding: var(--space-sm) 0; border-top: 1px solid var(--rule); font-size: var(--text-sm) }
.develop-how > li:first-child { border-top: 0; padding-top: 0 }
.develop-how > li::before { content: counter(develop-how); grid-row: span 2; color: var(--muted); font: 500 var(--text-sm)/1.6 var(--mono) }
.develop-how b { font-size: var(--text-md); font-weight: 500 }
.develop-how > li > span { color: var(--ink-2) }

/* the task page: the conversation, and its state beside it. A phone: a column with the status line first (it sticks under the top bar), then the steps line,
   the live turn, the thread with the composer last. 40rem: one grid column. 48rem: two. 60rem: main and side columns, the side one sticky */
.develop-task { grid-column: 1 / -1; display: flex; flex-direction: column; gap: var(--gap); min-width: 0 }
.develop-task-main, .develop-task-side { display: contents }
.develop-sum { order: 1 } .develop-steps { order: 2 } .develop-live { order: 3 } .develop-thread { order: 4 }
@media (max-width: 39.99rem) { .develop-sum:has(> details:not([open])) { position: sticky; top: calc(var(--bar-h) + env(safe-area-inset-top)); z-index: 4 } }
@media (min-width: 40rem) { .develop-task { display: grid; grid-template-columns: minmax(0, 1fr); align-items: start } }
@media (min-width: 48rem) and (max-width: 59.99rem) {
  .develop-task { grid-template-columns: repeat(2, minmax(0, 1fr)) }
  .develop-live, .develop-thread, .develop-sum:only-child { grid-column: 1 / -1 }
}
@media (min-width: 60rem) {
  .develop-task { grid-template-columns: minmax(0, 1fr) minmax(20rem, 24rem) }
  .develop-task-main, .develop-task-side { display: grid; gap: var(--gap); align-content: start; min-width: 0 }
  /* the state is one surface beside the talk: status over steps, a hairline between (not two panels). It stays in view while the thread scrolls
     (owner 2026-11-10), under the top bar; taller than the screen, the column scrolls on its own */
  .develop-task-side { gap: 0; background: var(--paper-2); border: 1px solid var(--rule); border-radius: var(--radius-card); position: sticky; top: calc(var(--bar-h) + env(safe-area-inset-top) + var(--space-md));
    max-height: calc(100dvh - var(--bar-h) - env(safe-area-inset-top) - 2 * var(--space-md)); overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin }
  .develop-task-side > section { background: none; border: 0; border-radius: 0 }
  .develop-task-side > section + section { border-top: 1px solid var(--rule) }
}
/* a wide screen: the talk keeps the width it is read at, the state 28rem beside it, both from the left edge (a thread centred in a 2000px panel only looked empty) */
@media (min-width: 100rem) { .develop-task { grid-template-columns: minmax(0, 64rem) 28rem; justify-content: start } }

/* Trạng thái and Các bước: one line on a phone that opens on a tap; whole panels from 60rem (the summary is then only the heading) */
.develop-fold > summary { min-height: 44px; align-items: center; color: var(--ink) }
.develop-fold > summary h2 { font-size: var(--text-md) }
.develop-fold-body { display: grid; gap: var(--space-sm); min-width: 0 }
.develop-sum-line { display: flex; align-items: center; gap: var(--space-xs); flex: 1 1 0; min-width: 0; overflow: hidden; white-space: nowrap; font-size: var(--text-sm); font-variant-numeric: tabular-nums }
.develop-sum-line b { font-weight: 600 }
@media (max-width: 59.99rem) {
  .develop-sum .develop-fold > summary h2 { display: none }
  .develop-foldable { padding-block: var(--space-3xs) }
  .develop-foldable:has(> details[open]) { padding-block: var(--space-sm) }
}
@media (min-width: 60rem) { .develop-sum-line { display: none } }
/* shown whole only where the browser can: without ::details-content a closed details would hide its body and the summary must stay pressable */
@media (min-width: 60rem) { @supports selector(::details-content) {
  .develop-fold > summary { min-height: 0; pointer-events: none; cursor: default; margin-bottom: var(--space-sm) }
  .develop-fold > summary::before { display: none }
  .develop-fold::details-content { content-visibility: visible }
} }

/* Claude at work: the trace, with the instrument's colour on its edge (amber is for the owner), plain grey while it waits for the runner */
.develop-live { box-shadow: inset 2px 0 0 var(--cool) }
.develop-live.is-queued { box-shadow: inset 2px 0 0 var(--rule-2) }
.develop-live .panel-head { align-items: center }
.develop-live .panel-head .act form { display: block }
.develop-acts { list-style: none; margin: 0; padding: 0; display: grid; font-size: var(--text-sm) }
.develop-acts > li { display: grid; grid-template-columns: 3.25rem minmax(0, 1fr); gap: var(--space-sm); padding: var(--space-xs) 0; border-top: 1px solid var(--rule); color: var(--ink-2) }
.develop-acts > li:first-child { border-top: 0; padding-top: 0 }
.develop-acts-now > li:last-child { color: var(--ink); font-weight: 500 }
.develop-acts-more { margin-bottom: var(--space-xs) }
.develop-acts-more > summary { min-height: 32px; margin: 0 }
.develop-acts-more[open] > summary { margin-bottom: var(--space-xs) }
.develop-acts time { color: var(--muted); font-family: var(--mono); font-size: var(--text-xs); line-height: 1.6; font-weight: 400 }
.develop-acts span { font-family: var(--mono); font-size: var(--text-xs); line-height: 1.6; overflow-wrap: anywhere }

/* The thread is a transcript, not bubbles: one surface, entries divided by hairlines, who and when in a column of their own where there is room.
   The owner's entries have an amber edge (amber is a person). A thread is read in a column: on a very wide screen it stays 60rem and centred (S11) */
.develop-msgs, .develop-typing, .develop-compose-box, .develop-compose-err, .develop-compose-note, div.develop-compose-off { max-width: 60rem; margin-inline: auto; width: 100% }
.develop-msgs { display: grid; min-width: 0 }
.develop-msgs .msg, .develop-typing { display: grid; row-gap: var(--space-2xs); min-width: 0; max-width: none; margin: 0; padding: var(--space-md) var(--space-sm); justify-self: stretch;
  background: none; border: 0; border-top: 1px solid var(--rule); border-radius: 0 }
.develop-msgs > .msg:first-child { border-top: 0 }
.develop-msgs .msg.me { box-shadow: inset 2px 0 0 var(--accent) }
.develop-msgs .who, .develop-typing .who { display: flex; flex-wrap: wrap; gap: var(--space-2xs) var(--space-xs); align-items: baseline; margin: 0 }
.develop-msgs .who > span:first-child, .develop-typing .who > span:first-child { color: var(--ink); font-size: var(--text-sm) }
.develop-msgs .msg.me .who > span:first-child { color: var(--accent) }
.develop-msgs .who time { font-weight: 400 }
.develop-msgs .md pre, .develop-msgs .md :not(pre) > code { background: var(--paper-3) }
.develop-sys { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-xs); font-size: var(--text-xs); color: var(--muted); padding: var(--space-xs) var(--space-sm) }
.develop-sys-who { font-weight: 500 }
.develop-sys p { flex-basis: 100%; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ink-2); font-size: var(--text-sm) }
.develop-sys .develop-sys-pre { font-family: var(--mono); font-size: var(--text-xs); line-height: 1.6 }
@media (min-width: 48rem) {
  .develop-msgs .msg, .develop-typing { grid-template-columns: 9rem minmax(0, 75ch); column-gap: var(--space-lg) }
  .develop-msgs .who, .develop-typing .who { grid-column: 1; grid-row: 1 / span 4; flex-direction: column; align-items: flex-start; align-content: start }
  .develop-msgs .msg > :not(.who), .develop-typing > :not(.who) { grid-column: 2 }
  .develop-sys { display: grid; grid-template-columns: 9rem minmax(0, 75ch); column-gap: var(--space-lg); row-gap: 0 }
  .develop-sys p { grid-column: 2; grid-row: 1 / span 2 }
}
/* the composer (owner 2026-11-09): stays at the foot of the screen while the thread scrolls (above the dock on a phone),
   on the panel's own colour so the messages pass under it; one field holds the text, the images and a button bar */
.develop-thread { --pad: var(--space-md); position: relative }
@media (min-width: 40rem) { .develop-thread { --pad: var(--space-lg) } }
.develop-compose { position: sticky; bottom: calc(var(--dock-h) + env(safe-area-inset-bottom)); z-index: 5; display: block;
  margin: 0 calc(-1 * var(--pad)); padding: var(--space-sm) max(var(--pad), var(--space-sm)); background: var(--paper-2); box-shadow: 0 -1px 0 var(--rule) }
@media (min-width: 40rem) { .develop-compose { bottom: 0; padding-bottom: max(var(--space-sm), env(safe-area-inset-bottom)) } }
/* a phone: the thread runs edge to edge (the entries had 264 px of text), and the keyboard takes the dock's place while typing */
@media (max-width: 39.99rem) {
  .develop-thread { --pad: var(--space-2xs); padding-inline: var(--pad); margin-inline: calc(-1 * var(--gutter)); border-inline: 0; border-radius: 0 }
  .develop-thread > .panel-head { padding-inline: var(--space-sm) }
  .develop-msgs .md pre { white-space: pre-wrap; overflow-wrap: anywhere }
  body:has(.develop-compose textarea:focus) .dock { display: none }
  body:has(.develop-compose textarea:focus) .develop-compose { bottom: 0 }
}
/* on the box, not the form: the "new messages" button sits above the form and must not be clipped */
@media (max-width: 39.99rem) { .develop-compose-box { max-height: calc(100dvh - var(--bar-h) - var(--dock-h) - 2 * var(--space-sm) - env(safe-area-inset-top) - env(safe-area-inset-bottom)); overflow-y: auto } }
/* the box is a field: the deepest ground in a 1px control line, its focus an outline that appears at once */
.develop-compose-box { display: grid; background: var(--paper-3); border: 1px solid var(--control); border-radius: var(--radius-inner) }
.develop-compose-box:has(textarea:focus-visible) { outline: 2px solid var(--focus); outline-offset: 1px }
.develop-compose-box textarea { field-sizing: content; min-height: calc(2lh + 2 * var(--space-sm)); max-height: 40vh; resize: none; overflow-y: auto;
  background: transparent; border: 0; border-radius: var(--radius-inner) var(--radius-inner) 0 0; padding: var(--space-sm) var(--space-md) var(--space-2xs) }
/* the box's outline is the focus mark for the text */
.develop-compose-box textarea:focus-visible { outline: none }
/* "/" suggestions: above the text, inside the box, so the box grows upwards from its place at the foot */
.develop-cmds { list-style: none; margin: 0; padding: var(--space-2xs); display: grid; max-height: min(40vh, 24rem); overflow-y: auto; overscroll-behavior: contain; border-bottom: 1px solid var(--rule) }
.develop-cmds[hidden] { display: none }
.develop-sr { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap }
.develop-cmds > li { display: grid; gap: var(--space-3xs); min-height: 44px; align-content: center; padding: var(--space-xs) var(--space-sm); border-radius: var(--radius-inner); cursor: pointer; min-width: 0 }
.develop-cmds > li[aria-selected="true"] { background: var(--accent-soft) }
@media (hover: hover) { .develop-cmds > li:hover { background: var(--paper-2) } }
.develop-cmd-name { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-xs); min-width: 0 }
.develop-cmd-name b { font-family: var(--mono); font-weight: 500; overflow-wrap: anywhere }
.develop-cmd-hint { color: var(--muted); font-size: var(--text-xs); overflow-wrap: anywhere }
.develop-cmd-desc { color: var(--ink-2); font-size: var(--text-sm); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden }
@media (hover: hover) { .develop-compose-box textarea:hover { background: transparent } }
.develop-compose-preview .develop-paste { padding: 0 var(--space-md) }
.develop-compose-preview .develop-paste:has(.develop-imgs:not([hidden]), .develop-hint:not(:empty)) { padding-top: var(--space-sm) }
.develop-compose-bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2xs) var(--space-xs); padding: var(--space-2xs) var(--space-xs) var(--space-xs) }
.develop-attach-btn { position: relative; display: inline-flex; align-items: center; gap: var(--space-2xs); min-height: 36px; padding: 0 var(--space-sm) 0 var(--space-xs);
  border-radius: var(--radius-inner); color: var(--ink-2); cursor: pointer; transition: background-color var(--dur-micro) var(--ease-out), color var(--dur-micro) var(--ease-out) }
.develop-attach-btn svg { width: 20px; height: 20px; flex-shrink: 0 }
.develop-attach-btn input { position: absolute; width: 1px; height: 1px; padding: 0; opacity: 0; overflow: hidden; clip-path: inset(50%) }
.develop-attach-btn:focus-within { outline: 2px solid var(--focus); outline-offset: 1px }
@media (hover: hover) { .develop-attach-btn:hover { background: var(--paper-2); color: var(--ink) } }
.develop-compose .develop-mode > summary { min-height: 36px; margin: 0; padding: 0 var(--space-sm) 0 var(--space-2xs); border-radius: var(--radius-inner);
  transition: background-color var(--dur-micro) var(--ease-out) }
.develop-compose .develop-mode { flex: 1 1 0; min-width: 0 }
.develop-compose .develop-mode > summary { max-width: 100%; gap: var(--space-2xs) }
.develop-compose .develop-mode > summary::before { display: none }
.develop-compose .develop-mode > summary b { font-weight: 500; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
/* in the bar the label is for screen readers; the icon says it */
.develop-mode-icon { display: none }
.develop-compose .develop-mode-icon { display: inline-flex; flex-shrink: 0 } .develop-compose .develop-mode-icon svg { width: 20px; height: 20px }
.develop-compose .develop-mode-k { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap }
@media (hover: hover) { .develop-compose .develop-mode > summary:hover { background: var(--paper-2) } }
/* open, the run mode takes a row of its own above the bar's buttons */
.develop-compose .develop-mode[open] { order: -1; flex-basis: 100%; padding: var(--space-2xs) var(--space-2xs) var(--space-sm); border-bottom: 1px solid var(--rule) }
.develop-compose .develop-mode[open] > summary { margin-bottom: var(--space-xs) }
/* the box never outgrows the screen: open, the run mode scrolls inside it (a 360x740 phone, review 2026-11-09) */
.develop-compose .develop-mode[open] .develop-mode-fields { max-height: 35dvh; overflow-y: auto; overscroll-behavior: contain }
.develop-compose-btns { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--space-xs); margin-left: auto; min-width: 0 }
.develop-compose-btns:has(.develop-confirm[open]) { flex-basis: 100% }
.develop-compose-btns > button, .develop-confirm > summary { min-height: 40px; padding: 0 var(--space-md) 0 var(--space-sm) }
.develop-compose-btns svg { width: 18px; height: 18px; flex-shrink: 0 }
/* while "Duyệt và làm" is open, its button is the one primary: Send steps back to an outline */
.develop-compose-btns:has(.develop-confirm[open]) > button[value="discuss"] { background: var(--paper-2); color: var(--ink); border-color: var(--rule-2) }
/* "Duyệt và làm" lets Claude edit files: a plain details beside Send, whose open part says what will happen and holds the real button */
.develop-confirm { min-width: 0 }
.develop-confirm > summary { display: inline-flex; align-items: center; justify-content: center; gap: var(--space-xs); font-size: var(--text-sm); font-weight: 500; color: var(--ink);
  background: var(--paper-2); box-shadow: inset 0 0 0 1px var(--rule-2); border-radius: var(--radius-inner); white-space: nowrap }
.develop-confirm > summary::before { display: none }
@media (hover: hover) { .develop-confirm > summary:hover { background: var(--paper) } }
.develop-confirm[open] { flex-basis: 100% }
/* the decision waits on the owner: an amber edge, no fill */
.develop-confirm-body { display: grid; gap: var(--space-sm); justify-items: start; padding: var(--space-xs) var(--space-md); box-shadow: inset 2px 0 0 var(--accent) }
.develop-confirm-body p { margin: 0; font-size: var(--text-sm); color: var(--ink) }
/* a phone: images and the run mode on one row, the buttons on the next, half and half */
@media (max-width: 39.99rem) {
  .develop-compose-bar { display: grid; grid-template-columns: auto minmax(0, 1fr) }
  .develop-compose .develop-mode[open], .develop-compose-btns { grid-column: 1 / -1 }
  .develop-compose-btns { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); margin-left: 0 }
  .develop-compose-btns > button { justify-self: stretch; min-width: 0; padding: 0 var(--space-sm) }
  .develop-confirm > summary { display: flex; padding: 0 var(--space-sm) }
  .develop-confirm[open], .develop-compose-btns:has(.develop-confirm[open]) > button, .develop-compose:not([data-state="reply"]) .develop-compose-btns > button { grid-column: 1 / -1 }
}
@media (pointer: coarse) {
  .develop-compose-btns > button, .develop-confirm > summary, .develop-attach-btn, .develop-compose .develop-mode > summary { min-height: 44px }
}
.develop-compose-note { padding-top: var(--space-xs) }
.develop-compose[hidden], .develop-newmsg[hidden] { display: none }
.develop-compose-note:empty { display: none }
/* the run mode and "Duyệt và làm" are for a new turn only; while one is open the box just adds to it */
.develop-compose:not([data-state="reply"]) :is(.develop-mode, .develop-confirm) { display: none }
.develop-compose.is-sending .develop-compose-box { opacity: 0.7 }
.develop-compose-err { color: var(--bad); font-size: var(--text-sm); padding: var(--space-2xs) var(--space-xs) 0 }
.develop-compose-err:empty { padding: 0 }
/* "new messages below": rides on top of the sticky box while the owner reads further up; an outline button, the composer's Send is the one primary */
.develop-newmsg { position: absolute; left: 50%; top: 0; transform: translate(-50%, calc(-100% - var(--space-xs))); min-height: 36px; padding: 0 var(--space-md);
  background: var(--paper-2); color: var(--ink); border-color: var(--rule-2); box-shadow: var(--shadow-raised) }
/* Claude at work, at the foot of the thread */
.develop-typing p { display: flex; align-items: center; gap: var(--space-sm); margin: 0; color: var(--ink-2); min-width: 0 }
.develop-typing .who { align-items: center }
.develop-typing-stop { margin-left: auto }
.develop-typing-stop button { min-height: 28px; padding: 0 var(--space-sm); font-size: var(--text-xs) }
.develop-typing p > span:last-child { font-size: var(--text-sm); overflow-wrap: anywhere; min-width: 0 }
.develop-typing .develop-typing-act { font-family: var(--mono); font-size: var(--text-xs); color: var(--cool) }
.develop-dots { display: inline-flex; gap: var(--space-2xs); flex-shrink: 0 }
.develop-dots i { width: 6px; height: 6px; border-radius: 50%; background: var(--cool); animation: develop-dot 1.2s ease-in-out infinite }
/* chat.js: the poll cannot reach the hub, so the dots stop (the words say why) */
.develop-typing.is-lost .develop-dots i { animation: none; opacity: 0.3 }
.develop-dots i:nth-child(2) { animation-delay: 0.15s } .develop-dots i:nth-child(3) { animation-delay: 0.3s }
@keyframes develop-dot { 0%, 80%, 100% { opacity: 0.25; transform: none } 40% { opacity: 1; transform: translateY(-3px) } }
@media (prefers-reduced-motion: reduce) { .develop-dots i { animation: none; opacity: 0.6 } }
/* copy a reply (added by chat.js) */
.develop-copy { margin-left: auto; min-height: 28px; padding: 0 var(--space-sm); font-size: var(--text-xs); font-weight: 500; background: transparent; color: var(--muted);
  border-color: var(--rule-2) }
@media (min-width: 48rem) { .develop-copy { margin: var(--space-2xs) 0 0 } }
@media (hover: hover) { .develop-copy:hover { background: var(--paper-3); color: var(--ink); border-color: var(--muted) } }
.develop-compose-off { padding-top: var(--space-sm); border-top: 1px solid var(--rule) }
div.develop-compose-off { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-xs) var(--space-md) }
div.develop-compose-off p { margin: 0 }
@media print { .develop-compose, .develop-compose-note, .develop-skip, .develop-newmsg { display: none } }
.develop-skip { position: absolute; left: var(--space-md); top: var(--space-xs); z-index: 6; padding: var(--space-xs) var(--space-md); border-radius: var(--radius-inner); background: var(--accent-fill); color: var(--accent-ink); font-weight: 500 }
.develop-skip:not(:focus) { width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap }
/* a table in a reply runs the width of the entry and scrolls sideways when it is wider: a thin bar says so (the shade of DEV-05 was a gradient) */
.develop-msgs .md .scroll { margin-inline: 0; padding-inline: 0; scrollbar-width: thin; scrollbar-color: var(--rule-2) transparent }
/* #latest, and any message chat.js scrolls to: html's scroll-padding-top already clears the top bar (core/style.ts); on a phone the sticky status line is under it too */
.develop-msgs > :is(#latest, .msg) { scroll-margin-top: var(--space-xs) }
@media (max-width: 39.99rem) { .develop-msgs > :is(#latest, .msg) { scroll-margin-top: calc(3.5rem + var(--space-xs)) } }

/* the state beside the talk */
.develop-sum-top { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-xs) var(--space-sm) }
.develop-figs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)) }
.develop-figs > div { display: grid; gap: var(--space-3xs); min-width: 0 }
.develop-figs > div + div { border-left: 1px solid var(--rule); padding-left: var(--space-md) }
.develop-sum .kv { margin: 0 }
.develop-build { margin-top: var(--space-sm) }
.develop-wt { display: grid; gap: var(--space-sm); padding-top: var(--space-sm); border-top: 1px solid var(--rule); min-width: 0 }
.develop-wt > div { display: grid; gap: var(--space-2xs); min-width: 0; justify-items: start }
.develop-cmd { display: block; justify-self: stretch; font-size: var(--text-xs); line-height: 1.5; padding: var(--space-xs) var(--space-sm); border-radius: var(--radius-inner);
  background: var(--paper-3); overflow-wrap: anywhere; user-select: all; -webkit-user-select: all }
.develop-status-form { padding-top: var(--space-sm); border-top: 1px solid var(--rule) }
.develop-ctx { display: grid; gap: var(--space-xs); padding-top: var(--space-sm); border-top: 1px solid var(--rule); min-width: 0 }
.develop-ctx-head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-xs) var(--space-sm) }
.develop-ctx-n { font-variant-numeric: tabular-nums; font-weight: 500 }
.develop-ctx-form { margin-left: auto }
.develop-ctx .develop-hint { margin: 0 }
.develop-sum .usage-line { padding-top: var(--space-sm); border-top: 1px solid var(--rule) } /* the account's usage under the context, plan §15 */
.develop-bar-warn { color: var(--warn) }
.develop-bar-warn::-webkit-progress-value { background: var(--warn) }
.develop-bar-warn::-moz-progress-bar { background: var(--warn) }

.develop-checks { list-style: none; margin: 0; padding: 0; display: grid }
.develop-checks > li { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--space-sm); align-items: start; padding: var(--space-xs) 0; border-top: 1px solid var(--rule); overflow-wrap: anywhere }
.develop-checks > li:first-child { border-top: 0 }
.develop-box { position: relative; width: 18px; height: 18px; margin-top: var(--space-3xs); border-radius: var(--radius-xs); box-shadow: inset 0 0 0 1px var(--control); flex-shrink: 0 }
/* a long step: two lines, the whole of it on a tap (a plain details, no script) */
.develop-step > summary { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; min-height: 0; font: inherit; color: inherit }
.develop-step > summary::before { display: none }
.develop-step[open] > summary { display: block; margin-bottom: 0 }
.develop-check-done { color: var(--muted) }
.develop-check-done .develop-box { background: var(--good); box-shadow: none }
.develop-check-done .develop-box::after { content: ""; position: absolute; left: 6px; top: 2.5px; width: 5px; height: 10px; border: solid var(--paper-2); border-width: 0 2px 2px 0; transform: rotate(45deg) }
/* Windows high contrast: a box-shadow edge is dropped, so the edges that say who waits on whom become borders */
@media (forced-colors: active) {
  .develop-lane-warn:not(.is-empty), .develop-msgs .msg.me, .develop-confirm-body, .develop-live { box-shadow: none; border-left: 2px solid Highlight }
  .develop-box { border: 1px solid ButtonText }
}
/* touch sizes, last: a rule above with the same specificity would win over a block placed before it */
@media (pointer: coarse) { .develop-copy, .develop-typing-stop button, .develop-acts-more > summary { min-height: 44px } }
`

export const develop: Module = {
  id: 'develop', title: 'Develop', group: 'develop',
  css: CSS,

  init: initStore,

  panel(_s, v) {
    // no title row: "Bảng task" and its sentence took 100 px before the first card (DEV-10); one line says who is busy, the buttons at its end
    const busy = listTasks(v.db).filter(t => t.status === 'discussing' || t.status === 'working').length
    return `<div class="board-head develop-top"><h2 class="develop-sr">Bảng task</h2><p>${busy ? `Claude đang làm ${busy} task` : 'Claude đang rảnh'}</p>
      <span class="act">${ENABLED.has('build') ? '<a class="btn ghost" href="/develop/build">Build và cài</a> ' : ''}<a class="btn" href="/develop/new">+ Task mới</a></span></div>${usageLine(v.slot('usage'), v.now)}${lanes(v)}`
  },

  waiting(_s, v): Waiting[] {
    return listTasks(v.db).filter(t => t.status === 'awaiting' || t.status === 'review')
      .map(t => ({ text: `#${t.id} ${cut(t.title, 70)}`, sub: `${STATUS_LABEL[t.status]}, ${repoName(t.repo)}${failure(v, t) ? ', lượt vừa rồi lỗi' : ''}`, at: t.updated_at, href: `/develop/task/${t.id}#latest` }))
  },

  alerts(_s, v): Alert[] {
    return listTasks(v.db).filter(t => (t.status === 'awaiting' || t.status === 'review') && v.now - t.updated_at > 86_400_000)
      .map(t => ({ tone: 'warn', text: `Task #${t.id} chờ bạn hơn 24h: ${cut(t.title, 60)}`, href: `/develop/task/${t.id}#latest` }))
  },

  routes: [
    { method: 'GET', path: '/develop/task/:id', handle: (req, v): Res => {
      const id = intParam(req), t = id ? getTask(v.db, id) : undefined
      if (!t) return { title: 'Không có task', body: board(section('Không tìm thấy', `${empty('Không có task với số này.')}<a href="/develop">Về bảng task</a>`)), status: 404 }
      // the reply box is open for the whole turn, and a reload would wipe what is being typed: chat.js keeps the page
      // current instead. Only a stopping turn (no box) reloads itself
      // without JavaScript, a page with a turn open still reloads every minute (noscript)
      const st = composeState(t, openTurn(v.db, t.id))
      return { title: `#${t.id} ${t.title}`, body: taskPage(v, t), noRefresh: true, live: true, noscriptRefresh: st !== 'reply' && st !== 'closed' }
    } },
    { method: 'GET', path: '/develop/all', handle: (req, v): Res => ({ title: 'Tất cả task', body: allPage(v, (req.query.get('q') ?? '').slice(0, 100)), noRefresh: true }) },
    { method: 'GET', path: '/develop/new', handle: (req, v): Res => {
      const jira = req.query.get('jira') ?? ''
      return { title: 'Task mới', body: newPage(newForm(v, { title: req.query.get('title') ?? '', body: req.query.get('body') ?? '', repo: req.query.get('repo') ?? '', jira }), jira ? `từ Jira ${jira}` : ''), noRefresh: true }
    } },
    { method: 'POST', path: '/develop/new', handle: async (req, v): Promise<Res> => {
      const title = (req.form.get('title') ?? '').trim().slice(0, 200), repo = req.form.get('repo') ?? ''
      if (!title || !REPOS.some(r => r.key === repo)) return { title: 'Thiếu thông tin', body: newPage('<p class="bad-t">Cần tiêu đề và repo hợp lệ.</p>' + newForm(v)), status: 400, noRefresh: true }
      const jira = (req.form.get('jira') ?? '').trim().slice(0, 40) || null
      const id = createTask(v.db, { title, body: (req.form.get('body') ?? '').slice(0, 20000), repo, jira_key: jira, ...parseMode(req.form) })
      const mid = addMessage(v.db, id, 'owner', `${title}\n\n${req.form.get('body') ?? ''}`.trim())
      await attach(v, id, mid, imagesOf(req))
      // imported tasks wait for an explicit start: their text came from Jira, not from the owner's hand
      if (req.form.get('start') === '1') startDiscussion(v, id)
      return { redirect: `/develop/task/${id}#latest` }
    } },
    { method: 'POST', path: '/develop/task/:id/send', handle: async (req, v): Promise<Res> => {
      const id = intParam(req), t = id ? getTask(v.db, id) : undefined
      // chat.js posts with ?js=1 and gets {ok, why} instead of a page; the form without the script gets the redirect
      const js = req.query.get('js') === '1'
      const back = (ok: boolean, why = ''): Res => js ? { json: { ok, why } } : { redirect: t ? `/develop/task/${t.id}#latest` : '/develop' }
      if (!t) return back(false, 'Không có task này.')
      const text = (req.form.get('text') ?? '').trim().slice(0, 20000), mode = req.form.get('mode'), uploads = imagesOf(req)
      // with a turn open, a message joins it (the runner writes it into the session); "Duyệt và làm" needs a turn of its own
      const refused = () => { const st = composeState(t, openTurn(v.db, t.id)); return st === 'closed' ? 'Task đã đóng.' : st === 'cancel' ? 'Lượt đang dừng, gửi lại sau khi dừng xong.'
        : st !== 'reply' && mode === 'execute' ? '"Duyệt và làm" mở lại khi lượt đang chạy xong.' : '' }
      const no = refused()
      if (no) return back(false, no)
      // images only, and none usable: say why and stop, rather than an empty bubble and a paid turn about nothing
      if (!text && uploads.length && !uploads.some(usable)) {
        addMessage(v.db, t.id, 'system', `Không gửi: ${SKIP_NOTE}`); return back(false, SKIP_NOTE)
      }
      const live = openTurn(v.db, t.id)
      // the run mode applies from the next turn on, and only from the full box (a turn is running: the box hides it);
      // a form without the fields (a page from before them) keeps the task's, and one without `isolated` at all (not
      // even the hidden 0, a page from before the worktree box) keeps the task's own choice
      if (!live && req.form.has('effort')) setMode(v.db, t.id, { ...parseMode(req.form), ...(req.form.has('isolated') ? {} : { isolated: t.isolated }) })
      // images go with the turn; a session that has not started yet gets every image of the task
      const send = (ids: number[]) => t.session_started ? ids : allFiles(v, t.id)
      if (mode === 'execute') {
        const ids = await postWithImages(v, t.id, uploads, () => addMessage(v.db, t.id, 'owner', text ? `Duyệt: ${text}` : 'Duyệt, làm đi.'))
        // sips gave the event loop away: a second tap may have queued a turn meanwhile, and a task gets one at a time
        if (openTurn(v.db, t.id)) return back(false, 'Đã có lượt khác bắt đầu, tin đã lưu nhưng chưa duyệt.')
        // the runner writes the full instructions at start (a worktree path may not exist yet); the turn carries the owner's note
        queueTurn(v.db, t.id, 'execute', text, send(ids))
      } else {
        // an empty press starts the discussion of a task that has none, and nothing else
        if (!text && !uploads.length) { if (!live && !t.session_started) { startDiscussion(v, t.id); return back(true) } return back(false, 'Tin trống.') }
        const said = text || '(chỉ gửi ảnh)'
        const ids = await postWithImages(v, t.id, uploads, () => addMessage(v.db, t.id, 'owner', text))
        if (refused()) return back(false, refused())
        // joining an open turn: that turn carries the task already, so just this message and its own images (review
        // 2026-11-09); `said` lets the runner word it for the session it joins (a note during an approved turn)
        const open = openTurn(v.db, t.id), joins = !!open || !!t.session_started
        // a command opens its message: before it, a session not started yet gets the task from the runner (taskPreamble)
        queueTurn(v.db, t.id, 'discuss', joins || ai.isCommand(said) ? replyPrompt(said) : `${taskMessage(t)}\n\n${replyPrompt(said)}`, joins ? ids : send(ids), Date.now(), said)
        if (open?.kind === 'execute') setStatus(v.db, t.id, 'working') // still the approved turn's task: it stays in its column
      }
      return back(true)
    } },
    // the "/" suggestions of a task's reply box (chat.js asks once): what claude offers in its repo
    { method: 'GET', path: '/develop/task/:id/commands', handle: (req, v): Res => {
      const id = intParam(req), t = id ? getTask(v.db, id) : undefined
      if (!t) return { json: [], status: 404 }
      return { json: ai.features.commands ? commandsFor(v.db, t.repo).map(c => ({ ...c, description: cut(c.description, 140) })) : [] }
    } },
    { method: 'GET', path: '/develop/paste.js', handle: (): Res => ({ file: PASTE, type: 'text/javascript; charset=utf-8' }) },
    { method: 'GET', path: '/develop/chat.js', handle: (): Res => ({ file: CHAT, type: 'text/javascript; charset=utf-8' }) },
    // what changed on a task page since message `after`: chat.js polls it (2 s while a turn is open, 15 s otherwise)
    { method: 'GET', path: '/develop/task/:id/live', handle: (req, v): Res => {
      const id = intParam(req), t = id ? getTask(v.db, id) : undefined
      if (!t) return { json: { gone: true }, status: 404 }
      const p = parts(v, t), after = Number(req.query.get('after')) || 0
      return { json: { state: p.state, after: lastId(p.msgs), messages: p.msgs.map((m, i) => m.id > after ? p.msg(m, i) : '').filter(Boolean), v: versions(p),
        typing: p.typing, live: p.live, status: p.sum, steps: p.stepsPanel, note: composeNote(t, p.state), placeholder: placeholder(p.state), mode: modeLabel(t, resolvedModels(v.db)), count: p.msgs.length } }
    } },
    { method: 'GET', path: '/develop/file/:id', handle: (req, v): Res => {
      const id = intParam(req), f = id ? getFile(v.db, id) : undefined
      const gone = { title: 'Không có ảnh', body: board(section('Không tìm thấy', `${empty('Không tìm thấy ảnh này.')}<a href="/develop">Về bảng task</a>`)), status: 404, noRefresh: true }
      try { return f ? { file: readFileSync(f.path), type: f.mime } : gone } catch { return gone }
    } },
    { method: 'POST', path: '/develop/task/:id/cancel', handle: (req, v): Res => {
      const id = intParam(req); if (id) requestCancel(v.db, id)
      return { redirect: `/develop/task/${id ?? ''}#latest` }
    } },
    { method: 'POST', path: '/develop/task/:id/status', handle: (req, v): Res => {
      const id = intParam(req), to = req.form.get('to') as TaskStatus
      if (id && getTask(v.db, id) && ['done', 'cancelled', 'awaiting'].includes(to) && !openTurn(v.db, id)) {
        setStatus(v.db, id, to); addMessage(v.db, id, 'system', `Owner chuyển trạng thái: ${STATUS_LABEL[to]}.`)
      }
      // closing lands on the status it just changed (a link ending in #latest would scroll away from the button pressed); reopening goes back to the talk
      return { redirect: `/develop/task/${id ?? ''}${to === 'awaiting' ? '#latest' : '#status'}` }
    } },
  ],
}
