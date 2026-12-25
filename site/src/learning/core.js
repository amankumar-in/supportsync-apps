// What every page of the learning site shares: the data, the server, the addresses and a way to build the page without writing HTML by hand.
export const state = { config: null, lib: null }

/** h('a.card', { href: '/learning/' }, 'text', otherNode). Text is always text: nothing from the content is read as HTML. */
export function h(tag, props, ...children) {
  if (props instanceof Node || typeof props !== 'object' || Array.isArray(props)) { children.unshift(props); props = null }
  const [first, ...classes] = tag.split('.')
  const [name, id] = first.split('#')
  const el = document.createElement(name || 'div')
  if (id) el.id = id
  if (classes.length) el.className = classes.join(' ')
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value)
    else if (key === 'class') el.className += ` ${value}`
    else if (key === 'value' || key === 'checked' || key === 'selected') el[key] = value
    else el.setAttribute(key, value === true ? '' : value)
  }
  el.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false))
  return el
}
/** Content may mark a word bold with <b>…</b>. Only that is honoured. */
export const rich = (text) => String(text).split(/<\/?b>/).map((part, i) => (i % 2 ? h('b', part) : part))

export class Refused extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code } }
export async function api(path, { method = 'GET', body, keepalive } = {}) {
  const answer = await fetch(`${state.config.api}/api/learning${path}`, { method, keepalive, credentials: 'include', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
  const data = await answer.json().catch(() => ({}))
  if (answer.status === 423) throw new Refused(423, 'session_locked', 'To change content, first unlock Support Sync in its own tab. Then save again; nothing you typed is lost.')
  if (!answer.ok) throw new Refused(answer.status, data.error?.code ?? data.code, data.error?.message ?? data.message ?? 'That did not work. Try again.')
  return data
}
export const reload = async () => { state.lib = await api('/library'); index() }

let byId = { video: new Map(), set: new Map() }
let progress = new Map(); let records = new Map()
function index() {
  byId = { video: new Map(state.lib.videos.map((v) => [v.id, v])), set: new Map(state.lib.sets.map((s) => [s.id, s])) }
  progress = new Map(state.lib.progress.map((p) => [p.video, p]))
  records = new Map(); for (const r of state.lib.finished) records.set(r.video, [...(records.get(r.video) ?? []), r])
}
export const video = (id) => byId.video.get(id)
export const set = (id) => byId.set.get(id)
export const sets = (kind) => state.lib.sets.filter((s) => s.kind === kind)
/** The videos of a course or path that this person can see, each once. */
export const lessonsOf = (s) => [...new Set(s.kind === 'path' ? s.steps.flatMap((step) => step.lessons) : s.lessons)].filter((id) => video(id) && !video(id).hidden)
export const progressOf = (id) => { const p = progress.get(id); return p && p.version === video(id)?.version ? p : null }
export const setProgress = (id, patch) => { const was = progressOf(id) ?? { video: id, version: video(id).version, position: 0, watched: false, quiz: false }; progress.set(id, { ...was, ...patch, at: new Date().toISOString() }) }
export const recordOf = (id) => records.get(id)?.find((r) => r.version === video(id)?.version) ?? null
export const addRecord = (id) => { if (!recordOf(id)) records.set(id, [...(records.get(id) ?? []), { video: id, version: video(id).version, title: video(id).title, at: new Date().toISOString() }]) }
/** done, changed (finished an earlier version), started or new. */
export const status = (id) => (recordOf(id) ? 'done' : records.get(id)?.length ? 'changed' : progressOf(id) ? 'started' : 'new')
export const STATUS = { done: 'Finished', changed: 'Changed, take again', started: 'Started', new: 'Not started' }
export const doneCount = (ids) => ids.filter((id) => status(id) === 'done').length
export const nextIn = (ids) => ids.find((id) => status(id) !== 'done') ?? ids[0]
export const recent = () => [...progress.values()].filter((p) => video(p.video) && !recordOf(p.video)).sort((a, b) => String(b.at).localeCompare(String(a.at))).map((p) => p.video)

export const minutes = (ids) => Math.max(1, Math.round(ids.reduce((sum, id) => sum + (video(id)?.seconds ?? 0), 0) / 60))
export const span = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`)
export const clock = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`

export const lessonHref = (id, context) => `/learning/lesson/${id}${context ? `?in=${context}` : ''}`
export const setHref = (s) => `/learning/${s.kind}/${s.id}`
let render = () => {}
export const onRender = (fn) => { render = fn }
export function go(path, replace) { history[replace ? 'replaceState' : 'pushState']({}, '', path); render(); window.scrollTo(0, 0) }
export const refresh = () => render()
let leaving = []
export const whenLeaving = (fn) => leaving.push(fn)
export const leave = () => { for (const fn of leaving.splice(0)) fn() }

export const bar = (done, total) => h('div.bar', { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': done, 'aria-label': `${done} of ${total} lessons finished` }, h('span', { style: `--p:${total ? (100 * done) / total : 0}%` }))
export const dot = (id) => h(`span.dot.${status(id)}`, { title: STATUS[status(id)] }, h('span.sr', STATUS[status(id)]))
export function toast(message) { const note = h('div.toast', { role: 'status' }, message); document.body.append(note); setTimeout(() => note.remove(), 5000) }
/** Runs a change and says what went wrong, if anything did. */
export const attempt = async (work) => { try { await work(); return true } catch (error) { toast(error.message); return false } }
