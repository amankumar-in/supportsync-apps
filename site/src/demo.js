// Book a demo: the open times of our own calendar. Questions first, then a day and a time, then the visitor's details.
// The request form of the page stays in place whenever the times cannot be loaded.
const box = document.querySelector('.form-box[data-times]')
const form = box.querySelector('form')
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone
const say = (options, at) => new Intl.DateTimeFormat('en-US', { timeZone: ZONE, ...options }).format(new Date(at))
const dayOf = (at) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at))
const clock = (at) => say({ hour: 'numeric', minute: '2-digit' }, at)
const zoneName = (at) => new Intl.DateTimeFormat('en-US', { timeZone: ZONE, timeZoneName: 'longGeneric' }).formatToParts(new Date(at)).find((part) => part.type === 'timeZoneName').value
const longDay = (at) => say({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }, at)

const make = (tag, props = {}, ...inside) => {
  const node = Object.assign(document.createElement(tag), props)
  for (const [name, value] of Object.entries(props)) if (name.includes('-')) node.setAttribute(name, value)
  node.append(...inside.filter((one) => one !== null && one !== undefined)); return node
}
const ask = async (path, body) => {
  const answer = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { signal: AbortSignal.timeout(6000) })
  const data = await answer.json().catch(() => null)
  if (answer.ok) return data
  throw Object.assign(new Error(data?.message ?? ''), { said: [400, 409, 429].includes(answer.status) && data?.message, status: answer.status })
}

/** The questions are set in our console, so they can change without a change here. */
const field = (q) => {
  const name = `q-${q.key}`; const small = q.required ? null : make('small', { textContent: ' (optional)' })
  if (q.type === 'multiselect') {
    const picks = (q.options ?? []).map((text) => make('label', {}, make('input', { type: 'checkbox', name, value: text }), make('span', { textContent: text })))
    if (picks.length > 12) return make('details', { className: 'more-picks' }, make('summary', {}, q.label, small), make('div', { className: 'picks' }, ...picks))
    return make('fieldset', { className: 'picks' }, make('legend', {}, q.label, small), ...picks)
  }
  if (q.type === 'checkbox') return make('p', { className: 'agree' }, make('input', { type: 'checkbox', id: name, name }), make('label', { htmlFor: name, textContent: q.label }))
  const common = { id: name, name, required: q.required, 'data-name': q.label }
  const input = q.type === 'dropdown' ? make('select', common, make('option', { value: '', textContent: 'Choose one' }), ...(q.options ?? []).map((text) => make('option', { value: text, textContent: text })))
    : q.type === 'textarea' ? make('textarea', { ...common, rows: 3, maxLength: 2000 }) : make('input', { ...common, type: 'text', maxLength: 200 })
  return make('p', {}, make('label', { htmlFor: name }, q.label, small), input)
}
const read = (within, questions) => Object.fromEntries(questions.map((q) => {
  const found = [...within.querySelectorAll(`[name="q-${q.key}"]`)]
  return [q.key, q.type === 'multiselect' ? found.filter((one) => one.checked).map((one) => one.value) : q.type === 'checkbox' ? found[0]?.checked : found[0]?.value.trim()]
}).filter(([, value]) => value && value.length !== 0))

const step = make('div', { className: 'steps', tabIndex: -1 })
/** Shows one step in place of the one before. The heading is read out by a screen reader. */
const show = (...inside) => { step.replaceChildren(...inside.filter(Boolean)); step.focus({ preventScroll: true }); requestAnimationFrame(() => { const { top } = box.getBoundingClientRect(); if (top < 90) window.scrollTo({ top: top + window.scrollY - 100, behavior: 'instant' }) }) }
const back = (run) => make('button', { type: 'button', className: 'back', textContent: 'Back', onclick: run })
const problem = () => make('p', { className: 'form-problem', role: 'alert', hidden: true })
const tell = (node, text) => { node.textContent = text; node.hidden = !text }
const FAILED = `This didn’t work. Please try again${form.dataset.email ? `, or email ${form.dataset.email}` : ''}.`

const start = async () => {
  form.hidden = true
  const waiting = make('p', { className: 'waiting', textContent: 'Loading available times…' }); box.prepend(waiting)
  let page
  try { page = await ask('/demo/open') } catch { page = null }
  waiting.remove(); form.hidden = false
  if (!page) return
  const first = page.questions.filter((q) => q.before); const later = page.questions.filter((q) => !q.before)
  let answers = {}; let found = null; let picked = null; let shownMonth = null; let given = {}
  form.hidden = true; box.prepend(step)

  const restore = (within) => {
    for (const [key, value] of Object.entries(answers)) for (const one of within.querySelectorAll(`[name="q-${key}"]`)) {
      if (one.type === 'checkbox') one.checked = Array.isArray(value) ? value.includes(one.value) : value === true; else one.value = value
    }
  }
  const firstWrong = (within, note) => {
    within.querySelectorAll('[aria-invalid]').forEach((one) => one.removeAttribute('aria-invalid'))
    const wrong = [...within.querySelectorAll('input, select, textarea')].find((one) => !one.checkValidity())
    if (!wrong) { tell(note, ''); return false }
    wrong.setAttribute('aria-invalid', 'true'); wrong.focus()
    tell(note, wrong.validity.valueMissing ? `${wrong.dataset.name.replace(/\?$/, '')} is required.` : `Enter a valid ${wrong.dataset.name.toLowerCase()}.`); return true
  }

  const load = async () => {
    const today = dayOf(Date.now()); const end = dayOf(Date.now() + 60 * 86_400_000)
    found = await ask('/demo/times', { answers: Object.fromEntries(Object.entries(answers).filter(([key]) => first.some((q) => q.key === key))), from: today, to: end })
    picked = null; shownMonth = null
  }

  const questions = () => {
    const note = problem(); const go = make('button', { className: 'btn btn-solid', textContent: 'Continue' })
    const ours = make('form', { noValidate: true, onsubmit: async (e) => {
      e.preventDefault(); if (firstWrong(ours, note)) return
      answers = { ...answers, ...read(ours, first) }; go.disabled = true
      try { await load(); if (found.type) times(); else details() } catch (error) { tell(note, error.said || FAILED); go.disabled = false }
    } }, make('h2', { textContent: 'About you' }), ...first.map(field), note, make('p', {}, go))
    show(ours); restore(ours)
  }

  const times = (message) => {
    const days = new Map(); for (const at of found.starts) days.set(dayOf(at), [...(days.get(dayOf(at)) ?? []), at])
    const open = [...days.keys()].sort()
    const head = [make('h2', { textContent: 'Choose a time' }), make('p', { className: 'form-note', textContent: `${found.minutes} minutes` })]
    if (!open.length) {
      return show(...head, make('p', { textContent: 'There are no open times in the next weeks. Send us a request and we will arrange a time with you.' }), make('p', {}, make('button', { type: 'button', className: 'btn btn-solid', textContent: 'Request a demo', onclick: () => details() })), first.length ? back(questions) : null)
    }
    let day = picked ? dayOf(picked) : open[0]; shownMonth ??= day.slice(0, 7)
    const months = [...new Set(open.map((d) => d.slice(0, 7)))]; const calendar = make('div', { className: 'cal' }); const list = make('div', { className: 'slots' })
    const note = problem(); tell(note, message ?? '')
    const drawTimes = () => {
      const starts = days.get(day) ?? []; const hour = (at) => Number(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hour: 'numeric', hourCycle: 'h23' }).format(new Date(at)))
      const part = (title, from, to) => { const own = starts.filter((at) => hour(at) >= from && hour(at) < to); return own.length ? make('div', {}, make('h4', { textContent: title }), make('div', { className: 'strip' }, ...own.map((at) => make('button', { type: 'button', textContent: clock(at), onclick: () => { picked = at; details() } })))) : null }
      list.replaceChildren(make('h3', { textContent: longDay(starts[0]), 'aria-live': 'polite' }), ...[part('Morning', 0, 12), part('Afternoon', 12, 17), part('Evening', 17, 24)].filter(Boolean), make('p', { className: 'form-note', textContent: `Times are in ${zoneName(starts[0])}.` }))
    }
    const drawMonth = () => {
      const [year, month] = shownMonth.split('-').map(Number); const lead = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); const count = new Date(Date.UTC(year, month, 0)).getUTCDate()
      const words = (options, date) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options }).format(date)
      const turn = (by, label, sign) => { const to = months[months.indexOf(shownMonth) + by]; return make('button', { type: 'button', className: 'turn', disabled: !to, 'aria-label': label, textContent: sign, onclick: () => { shownMonth = to; day = open.find((d) => d.startsWith(to)); drawMonth(); drawTimes(); calendar.querySelectorAll('.turn')[by < 0 ? 0 : 1].focus() } }) }
      const cells = Array.from({ length: count }, (_, k) => {
        const key = `${shownMonth}-${String(k + 1).padStart(2, '0')}`; const free = days.has(key)
        return make('button', { type: 'button', disabled: !free, textContent: k + 1, 'aria-label': words({ weekday: 'long', month: 'long', day: 'numeric' }, new Date(Date.UTC(year, month - 1, k + 1))), 'aria-pressed': String(key === day), onclick: () => { day = key; calendar.querySelectorAll('[aria-pressed=true]').forEach((one) => one.setAttribute('aria-pressed', 'false')); calendar.querySelectorAll('.days button')[k].setAttribute('aria-pressed', 'true'); drawTimes() } })
      })
      if (cells[0]) cells[0].style.gridColumnStart = lead + 1
      calendar.replaceChildren(make('div', { className: 'cal-head' }, turn(-1, 'Previous month', '‹'), make('strong', { textContent: words({ month: 'long', year: 'numeric' }, new Date(Date.UTC(year, month - 1, 1))) }), turn(1, 'Next month', '›')), make('div', { className: 'week-days', 'aria-hidden': 'true' }, ...['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => make('span', { textContent: d }))), make('div', { className: 'days' }, ...cells))
    }
    drawMonth(); drawTimes()
    show(...head, note, make('div', { className: 'choose' }, calendar, list), first.length ? back(questions) : null)
  }

  /** The fields of the page's own form, so that they are written once. */
  const details = () => {
    const note = problem(); const own = [...form.querySelectorAll('.half, .trap, .agree')].map((one) => one.cloneNode(true)); const talk = found && !found.type
    if (talk) { const agency = own.map((one) => one.querySelector('[name=company]')).find(Boolean); agency.required = false; agency.closest('p').querySelector('label').append(make('small', { textContent: ' (optional)' })) }
    const button = make('button', { className: 'btn btn-solid', textContent: picked ? 'Book demo' : talk ? 'Send message' : 'Send request' })
    const ours = make('form', { noValidate: true, onsubmit: async (e) => {
      e.preventDefault(); if (firstWrong(ours, note)) return
      const data = new FormData(ours); given = Object.fromEntries([...data].filter(([key]) => !key.startsWith('q-'))); answers = { ...answers, ...read(ours, later) }
      button.disabled = true
      try { if (picked && page.code) { await ask('/demo/code', { email: given.email }); code() } else await finish(note) } catch (error) { if (error.said) tell(note, error.said); else await request(note) }
      button.disabled = false
    } }, make('h2', { textContent: 'Your details' }), picked ? make('p', { className: 'chosen' }, make('strong', { textContent: `${longDay(picked)}, ${clock(picked)}` }), ` ${zoneName(picked)}`) : null, ...own.slice(0, -1), ...(talk ? [make('p', {}, make('label', { htmlFor: 'help', textContent: 'How can we help?' }), make('textarea', { id: 'help', name: 'need', rows: 4, maxLength: 4000, required: true, 'data-name': 'How can we help' }))] : later.map(field)), own.at(-1), note, make('p', {}, button), make('p', { className: 'form-note', textContent: page.note ?? '' }))
    show(ours, back(() => { given = Object.fromEntries([...new FormData(ours)].filter(([key]) => !key.startsWith('q-'))); answers = { ...answers, ...read(ours, later) }; if (found?.type) times(); else questions() }))
    restore(ours); for (const [key, value] of Object.entries(given)) { const one = ours.elements[key]; if (one?.type === 'checkbox') one.checked = value === 'on'; else if (one) one.value = value }
  }

  const code = () => {
    const note = problem(); const input = make('input', { id: 'code', name: 'code', type: 'text', inputMode: 'numeric', autocomplete: 'one-time-code', maxLength: 8, required: true, 'data-name': 'Code' })
    const button = make('button', { className: 'btn btn-solid', textContent: 'Book demo' })
    const ours = make('form', { noValidate: true, onsubmit: async (e) => {
      e.preventDefault(); if (firstWrong(ours, note)) return
      button.disabled = true; await finish(note, input.value.trim()); button.disabled = false
    } }, make('h2', { textContent: 'Check your email' }), make('p', { textContent: `We sent a 6-digit code to ${given.email}. Enter it here to book your demo.` }), make('p', { className: 'code' }, make('label', { htmlFor: 'code', textContent: 'Code' }), input), note, make('p', {}, button),
    make('p', { className: 'form-note' }, 'No code? ', make('button', { type: 'button', className: 'plain', textContent: 'Send it again', onclick: async (e) => { e.target.disabled = true; try { await ask('/demo/code', { email: given.email }); tell(note, ''); e.target.textContent = 'Sent again' } catch (error) { tell(note, error.said || FAILED); e.target.disabled = false } } }), ' or ', make('button', { type: 'button', className: 'plain', textContent: 'send a request instead', onclick: () => request(note) })))
    show(ours, back(details)); input.focus({ preventScroll: true })
  }

  const post = (more) => ask('/send', { ...given, kind: 'demo', consent: given.consent === 'on', answers, zone: ZONE, type: found?.type, ...more })
  const finish = async (note, typed) => {
    try { done(await post(picked ? { start: picked, code: typed } : {})) } catch (error) {
      if (error.status === 409) { try { await load() } catch { return tell(note, FAILED) } return times('That time was just taken. Please choose another.') }
      tell(note, error.said || FAILED)
    }
  }
  /** Without a booking: the wanted time goes to us in the email. */
  const request = async (note) => { try { done(await post({ wanted: picked })) } catch (error) { tell(note, error.said || FAILED) } }

  const done = ({ booked }) => {
    const panel = document.getElementById('sent').cloneNode(true); panel.hidden = false; panel.removeAttribute('id')
    if (!found.type) panel.querySelector('p').textContent = 'We received your message and will get back to you.'
    if (booked) {
      panel.querySelector('h2').textContent = 'Your demo is booked'
      panel.querySelector('p').replaceChildren(make('strong', { textContent: `${longDay(booked.start)}, ${clock(booked.start)}` }), ` ${zoneName(booked.start)}`)
      panel.append(make('p', { textContent: `We sent the invitation to ${given.email}.` }), booked.manage ? make('p', {}, make('a', { className: 'plain', href: booked.manage, textContent: 'Change or cancel' })) : '')
    }
    show(panel)
  }

  if (first.length) questions(); else try { await load(); if (found.type) times(); else details() } catch { step.remove(); form.hidden = false }
}
start()
