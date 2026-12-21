// The task page as a chat (owner 2026-11-09). Loaded after paste.js; without it the page still works (the form posts and
// the page reloads). What it adds:
//  - Enter sends on a keyboard, Shift+Enter makes a new line; a touch keyboard has no Shift, so there Enter stays a new
//    line and the button sends (as in ChatGPT's app). Cmd/Ctrl+Enter sends anywhere. Never while an IME is composing
//    (Vietnamese Telex/VNI): that Enter belongs to the IME.
//  - sending does not reload the page; the box empties, the draft is kept in this browser until the message is in;
//  - the thread updates itself from /develop/task/:id/live: new messages, "Claude đang…", the panels, what the box
//    offers (2 s while a turn is open, 15 s otherwise, slower in a background tab);
//  - the view follows new messages when it is at the bottom (a reply taller than the reading area is read from its top),
//    otherwise a button says there are new ones;
//  - three polls in a row that fail (Tailscale or the Mac mini dropped): the page says it lost the connection;
//  - a copy button on Claude's replies;
//  - "/" at the start of the box lists the commands and skills claude offers in the task's repo (plan §12): filtered as
//    the name is typed; arrows and Enter or Tab pick on a keyboard, a tap picks on a phone, Escape closes.
// Everything put into the page is HTML the hub rendered and escaped (develop/index.ts), or text set as text.
{
  const msgs = document.querySelector('.develop-msgs[data-task]')
  const form = document.querySelector('form.develop-compose')
  if (msgs && form) {
    const id = msgs.dataset.task, base = `/develop/task/${id}`
    const ta = form.querySelector('textarea'), sendBtn = form.querySelector('button[value=discuss]')
    const err = document.getElementById('compose-err'), note = document.getElementById('compose-note')
    const off = document.getElementById('compose-off'), pill = document.getElementById('newmsg')
    const keyboard = matchMedia('(hover: hover) and (pointer: fine)')
    let after = Number(msgs.dataset.after) || 0, state = form.dataset.state, busy = false, timer = 0
    // paste.js added its hint to the placeholder: keep it when the placeholder changes with the state
    const hint = ta.placeholder.slice((ta.dataset.base ?? '').length)
    // what each panel the hub renders is now (a hash from the hub), so an unchanged one is not rebuilt (focus, taps)
    const seen = new Map(['typing', 'live', 'status', 'steps'].map(k => [k, msgs.dataset['v' + k[0].toUpperCase() + k.slice(1)]]))

    const KEY = `develop-draft-${id}`
    // storage can be off (private window, blocked site data): the box then simply starts empty
    const draft = {
      get: () => { try { return localStorage.getItem(KEY) ?? '' } catch { return '' } },
      set: v => { try { if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY) } catch { /* not kept */ } },
    }
    if (!ta.value) ta.value = draft.get()
    let saving = 0
    ta.addEventListener('input', () => { clearTimeout(saving); saving = setTimeout(() => draft.set(ta.value.trim() ? ta.value : ''), 300) })

    const atBottom = () => innerHeight + scrollY >= document.documentElement.scrollHeight - 160
    const toBottom = smooth => scrollTo({ top: document.documentElement.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
    // a jump, not a glide: it can be a long way down
    pill.addEventListener('click', () => { pill.hidden = true; toBottom(false) })
    addEventListener('scroll', () => { if (!pill.hidden && atBottom()) pill.hidden = true }, { passive: true })

    const addCopy = () => msgs.querySelectorAll('.msg:not(.me) > .who').forEach(who => {
      if (who.querySelector('.develop-copy')) return
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'develop-copy', textContent: 'Chép' })
      const when = who.querySelector('time')?.textContent
      b.setAttribute('aria-label', 'Chép tin của Claude' + (when ? ', ' + when : '')) // a screen reader lists dozens of these: say which
      b.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(who.parentElement.querySelector('.md')?.innerText ?? ''); b.textContent = 'Đã chép' } catch { b.textContent = 'Không chép được' }
        setTimeout(() => { b.textContent = 'Chép' }, 1500)
      })
      who.append(b)
    })
    addCopy()

    // an element the hub renders by id: replaced when it changed, removed when gone, put in place when new. Focus inside
    // it moves to the same control in the new one (the stop button, a status button)
    const swap = (elId, html, v, place) => {
      if (seen.get(elId) === v) return false
      seen.set(elId, v)
      const el = document.getElementById(elId)
      if (!html) { el?.remove(); return !!el }
      if (!el) { place(html); return true }
      const f = el.contains(document.activeElement) ? document.activeElement : null
      // a fold's summary has no form and no value: it is found again by its fold's name
      const sumFold = f?.closest('summary')?.parentElement?.dataset?.fold
      const key = !sumFold && f && (f.closest('form')?.getAttribute('action') ?? '') + '|' + (f.getAttribute('value') ?? '')
      // a fold the owner opened (the status on a phone, earlier actions) stays open: the panel is rebuilt each time its numbers change
      const opened = [...el.querySelectorAll('details[data-fold][open]')].map(d => d.dataset.fold)
      el.outerHTML = html
      for (const k of opened) { const d = document.getElementById(elId)?.querySelector(`details[data-fold="${k}"]`); if (d) d.open = true }
      if (sumFold) document.getElementById(elId)?.querySelector(`details[data-fold="${sumFold}"] > summary`)?.focus({ preventScroll: true })
      if (key) [...document.getElementById(elId)?.querySelectorAll('button, a') ?? []]
        .find(b => (b.closest('form')?.getAttribute('action') ?? '') + '|' + (b.getAttribute('value') ?? '') === key)?.focus({ preventScroll: true })
      return true
    }
    // "Claude đang…" changes its words in place: a status region swapped whole is not read out
    const typing = (html, v) => {
      if (seen.get('typing') === v) return false
      seen.set('typing', v)
      const el = document.getElementById('typing')
      if (!html) { el?.remove(); return !!el }
      const next = new DOMParser().parseFromString(html, 'text/html').getElementById('typing')
      if (!el || !next) { el?.remove(); (off ?? form).insertAdjacentHTML('beforebegin', html); return true }
      el.querySelector('p > span:last-child').replaceWith(next.querySelector('p > span:last-child'))
      // the stop button: its words and whether it is there change with the turn (a stopping turn has none)
      const stop = el.querySelector('.who form'), want = next.querySelector('.who form')
      if (stop && !want) stop.remove()
      else if (!stop && want) el.querySelector('.who').append(want)
      else if (stop && want && stop.innerHTML !== want.innerHTML) stop.replaceWith(want)
      return true
    }
    // the opened "Duyệt và làm" line is for one decision: left open it would be one tap from approving edits next time
    const closeConfirm = () => form.querySelectorAll('details.develop-confirm[open]').forEach(d => { d.open = false })
    const setState = j => {
      if (j.state === 'closed') return location.reload() // closed elsewhere: the whole page changes
      if (j.state !== 'reply') closeConfirm()
      state = j.state
      form.dataset.state = state; form.hidden = state === 'cancel'
      if (off) off.hidden = state !== 'cancel'
      ta.dataset.base = j.placeholder; ta.placeholder = j.placeholder + hint
      if (seen.get('compose-note') !== j.note) { seen.set('compose-note', j.note); note.innerHTML = j.note }
    }
    const modeLabel = form.querySelector('.develop-mode summary b')
    // polls that failed in a row. From 3 the bubble and the line under the box say so, instead of a "Claude đang…" that
    // looks alive; the first good poll takes it back (a blip of one or two polls stays quiet)
    let missed = 0
    const LOST = 'Mất kết nối, đang thử lại'
    const link = ok => {
      const t = document.getElementById('typing')
      if (ok) { if (missed >= 3) { say(''); t?.classList.remove('is-lost') } missed = 0; return }
      if (++missed < 3) return
      say(LOST)
      const s = t?.querySelector('p > span:last-child')
      // seen '' matches no hash: the next good poll puts the real line back
      if (s && s.textContent !== LOST) { s.textContent = LOST; s.className = ''; t.classList.add('is-lost'); seen.set('typing', '') }
    }
    const apply = (j, follow) => {
      const stick = follow || atBottom()
      // one answer per poll is in flight, and a message already shown is never added again
      let firstNew = null // the first new reply of Claude's
      const fresh = j.messages.filter(h => { const m = /data-id="(\d+)"/.exec(h); return !m || !msgs.querySelector(`[data-id="${m[1]}"]`) })
      if (fresh.length) {
        msgs.querySelector(':scope > .empty')?.remove()
        // a batch of the hub's own notes carries no #latest (the newest message Claude or the owner wrote keeps it)
        if (fresh.some(h => /^<div [^>]*\bid="latest"/.test(h))) document.getElementById('latest')?.removeAttribute('id')
        for (const h of fresh) msgs.insertAdjacentHTML('beforeend', h)
        firstNew = [...msgs.children].slice(-fresh.length).find(el => el.matches('.msg:not(.me)'))
        addCopy()
      }
      after = Math.max(after, j.after)
      const moved = typing(j.typing, j.v.typing)
      swap('live', j.live, j.v.live, h => document.querySelector('.develop-task-main')?.insertAdjacentHTML('afterbegin', h))
      swap('status', j.status, j.v.status, h => document.querySelector('.develop-task-side')?.insertAdjacentHTML('afterbegin', h))
      swap('steps', j.steps, j.v.steps, h => document.getElementById('status')?.insertAdjacentHTML('afterend', h))
      if (modeLabel && modeLabel.textContent !== j.mode) modeLabel.textContent = j.mode
      if (j.state !== state || seen.get('compose-note') !== j.note) setState(j)
      if (fresh.length || moved) {
        if (!stick) { if (fresh.length) pill.hidden = false }
        // a reply taller than the room above the box is read from its top, as #latest opens it; the foot would skip its start
        else if (firstNew && firstNew.offsetHeight > (form.hidden ? innerHeight : Math.min(innerHeight, form.getBoundingClientRect().top)) - parseFloat(getComputedStyle(firstNew).scrollMarginTop || '0') - parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop || '0')) firstNew.scrollIntoView({ block: 'start', behavior: 'smooth' })
        else toBottom(true)
      }
    }
    // one poll at a time: a call made while one is out runs once more after it (two answers with the same `after`
    // would add the same messages twice)
    let inflight = null, again = false, follow = false
    const poll = async f => {
      follow ||= !!f
      if (inflight) { again = true; return inflight }
      clearTimeout(timer)
      inflight = (async () => {
        do {
          again = false
          const f2 = follow; follow = false
          try {
            const r = await fetch(`${base}/live?after=${after}`, { cache: 'no-store' })
            if (r.ok) { const j = await r.json(); link(true); apply(j, f2) } else link(false)
          } catch { link(false) /* offline for a moment: the next poll tries again */ }
        } while (again)
      })()
      await inflight
      inflight = null
      timer = setTimeout(poll, document.hidden ? 60_000 : state === 'reply' ? 15_000 : 2_000)
    }
    document.addEventListener('visibilitychange', () => { if (!document.hidden) poll() })
    timer = setTimeout(poll, state === 'reply' ? 15_000 : 2_000)

    // the "/" suggestions: fetched once (again after a failure), only while the box holds "/name" and nothing else
    const list = document.getElementById('compose-cmds'), count = document.getElementById('compose-cmds-n')
    let cmds = null, shown = [], active = -1
    // an empty list is asked again next time: the runner saves it when a turn starts, maybe after this page opened
    const load = () => fetch(`${base}/commands`, { cache: 'no-store' }).then(r => r.ok ? r.json() : Promise.reject())
      .then(a => { if (!a.length) cmds = null; return a }).catch(() => { cmds = null; return [] })
    const typed = () => /^\/([\w:.-]*)$/.exec(ta.value)
    // a textarea cannot say it opened a list (aria-expanded is not exposed on a textbox): a polite line says it instead
    const announce = text => { if (count && count.textContent !== text) count.textContent = text }
    const close = () => {
      if (!list || list.hidden) return
      list.hidden = true; shown = []; active = -1; announce('')
      ta.setAttribute('aria-expanded', 'false'); ta.removeAttribute('aria-activedescendant')
    }
    const mark = i => {
      active = i
      list.querySelectorAll('[role=option]').forEach((li, j) => li.setAttribute('aria-selected', String(j === i)))
      if (i < 0) return ta.removeAttribute('aria-activedescendant')
      ta.setAttribute('aria-activedescendant', `cmd-${i}`); list.children[i]?.scrollIntoView({ block: 'nearest' })
    }
    const pick = c => {
      ta.value = `/${c.name} `; close()
      ta.focus({ preventScroll: true }); ta.setSelectionRange(ta.value.length, ta.value.length)
      ta.dispatchEvent(new Event('input')) // the draft keeps it
    }
    const el = (tag, cls, text) => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, text != null ? { textContent: text } : {})
    const suggest = async () => {
      if (!list || !typed()) return close()
      const all = await (cmds ??= load())
      const m = typed() // the box may have changed while the list came
      if (!m) return close()
      const q = m[1].toLowerCase(), name = c => c.name.toLowerCase()
      shown = [...all.filter(c => name(c).startsWith(q)), ...all.filter(c => !name(c).startsWith(q) && name(c).includes(q))].slice(0, 8)
      if (!shown.length) return close()
      list.replaceChildren(...shown.map((c, i) => {
        const li = Object.assign(el('li'), { id: `cmd-${i}` }), head = el('span', 'develop-cmd-name')
        li.setAttribute('role', 'option'); li.setAttribute('aria-selected', 'false')
        head.append(el('b', '', `/${c.name}`)); if (c.hint) head.append(el('span', 'develop-cmd-hint', c.hint))
        li.append(head); if (c.description) li.append(el('span', 'develop-cmd-desc', c.description))
        li.addEventListener('click', () => pick(c))
        return li
      }))
      list.hidden = false; ta.setAttribute('aria-expanded', 'true')
      announce(`${shown.length} lệnh. Mũi tên hoặc chạm để chọn.`)
      mark(keyboard.matches ? 0 : -1) // a phone has no arrows: nothing is chosen until tapped, Enter stays a new line
    }
    // the box keeps the focus whatever is pressed in the list: a row, its padding, its scrollbar (review 2026-11-16)
    list?.addEventListener('mousedown', e => e.preventDefault())
    ta.addEventListener('input', suggest)
    ta.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== ta) close() }, 200))

    const say = text => { err.textContent = text }
    ta.addEventListener('keydown', e => {
      // the same IME guard as sending (Safari ends a Telex word with an Enter of keyCode 229); Cmd/Ctrl+Enter still sends
      if (list && !list.hidden && shown.length && !e.isComposing && e.keyCode !== 229) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault(); return mark(e.key === 'ArrowDown' ? (active + 1) % shown.length : active > 0 ? active - 1 : shown.length - 1)
        }
        if ((e.key === 'Enter' || e.key === 'Tab') && active >= 0 && !e.shiftKey && !e.metaKey && !e.ctrlKey) { e.preventDefault(); return pick(shown[active]) }
        if (e.key === 'Escape') { e.preventDefault(); return close() }
      }
      if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || e.shiftKey || e.altKey) return
      if (!(e.metaKey || e.ctrlKey || keyboard.matches)) return
      e.preventDefault()
      if (!busy && (ta.value.trim() || form.querySelector('input[type=file]')?.files.length)) form.requestSubmit(sendBtn)
    })
    form.addEventListener('submit', async e => {
      e.preventDefault()
      if (busy) return
      const body = new FormData(form, e.submitter)
      // what goes now: text typed or images pasted while it is on its way stay in the box
      const text = ta.value, nFiles = form.querySelector('input[type=file]')?.files.length ?? 0
      busy = true; say(''); close(); form.classList.add('is-sending')
      const buttons = [...form.querySelectorAll('button[type=submit]')]; buttons.forEach(b => { b.disabled = true })
      try {
        const r = await fetch(`${form.action}?js=1`, { method: 'POST', body })
        const j = (r.headers.get('content-type') ?? '').includes('json') ? await r.json() : { ok: false, why: (await r.text()).slice(0, 200) }
        if (j.ok) {
          // not form.reset(): it would put the run mode back to what the page was loaded with (review 2026-11-09)
          ta.value = ta.value.startsWith(text) ? ta.value.slice(text.length).replace(/^\s+/, '') : ta.value
          draft.set(ta.value.trim() ? ta.value : '')
          closeConfirm()
          form.dispatchEvent(new CustomEvent('develop:sent', { detail: nFiles })) // paste.js drops the images that went
          await poll(true)
        } else say(j.why || 'Chưa gửi được, thử lại.')
      } catch { say('Mất kết nối, tin chưa gửi. Thử lại.') }
      finally { busy = false; form.classList.remove('is-sending'); buttons.forEach(b => { b.disabled = false }); ta.focus({ preventScroll: true }) }
    })
  }
}
