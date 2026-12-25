// Editing, for SupportSync administrators: a form over the page for a video, a course or a learning path, and the Manage page.
import { state, h, api, video, set, sets, reload, refresh, go, attempt, toast, lessonHref, setHref, span } from './core.js'
import { ROLES } from './pages.js'

export const editButton = (open) => (state.lib.me.editor ? h('button.btn.plain', { type: 'button', onclick: open }, 'Edit') : null)

function dialog(title, fields, onSave, onRemove) {
  const box = h('dialog', { 'aria-label': title })
  const close = () => { box.close(); box.remove() }
  const save = h('button.btn', 'Save')
  box.append(h('form', {
    onsubmit: async (e) => {
      e.preventDefault(); save.disabled = true
      if (await attempt(async () => { await onSave(); await reload() })) { close(); refresh(); toast('Saved.') } else save.disabled = false
    },
  }, h('h2', title), fields, h('div.dialog-end',
    onRemove ? h('button.link.danger', { type: 'button', onclick: async () => { if (confirm('Delete it for everybody? This cannot be undone.') && await attempt(async () => { await onRemove(); await reload() })) { close(); go('/learning/manage') } } }, 'Delete') : h('span'),
    h('button.btn.plain', { type: 'button', onclick: close }, 'Cancel'), save)))
  box.addEventListener('cancel', () => box.remove())
  document.body.append(box); box.showModal()
}
const field = (label, input, hint) => h('label.field', h('span', label), input, hint ? h('em', hint) : null)
const input = (value, props) => h('input', { value: value ?? '', ...props })
const area = (value, rows = 3) => h('textarea', { rows, value: value ?? '' })
const lines = (el) => el.value.split('\n').map((l) => l.trim()).filter(Boolean)
const both = (label, value) => { const en = area((value?.en ?? []).join('\n'), 5); const es = area((value?.es ?? []).join('\n'), 5); return { node: [field(`${label}, English (one per line)`, en), field(`${label}, Spanish (one per line)`, es)], value: () => (lines(en).length || lines(es).length ? { en: lines(en), es: lines(es) } : null) } }
const rolePicker = (chosen) => { const boxes = Object.entries(ROLES).map(([code, name]) => [code, h('input', { type: 'checkbox', checked: chosen.includes(code) }), name]); return { node: h('fieldset', h('legend', 'For these jobs'), h('div.chips', boxes.map(([, box, name]) => h('label.inline', box, ' ', name)))), value: () => boxes.filter(([, box]) => box.checked).map(([code]) => code) } }

/** Sends one file straight to storage and gives back its name there. */
async function upload(file, type = file.type) {
  const { key, url } = await api('/admin/upload', { method: 'POST', body: { type } })
  const answer = await fetch(url, { method: 'PUT', body: file, headers: { 'content-type': type } })
  if (!answer.ok) throw new Error('The file did not upload. Try again.')
  return key
}
/** The length of a video file, and a picture of it for the cover. */
function read(file) {
  return new Promise((done, failed) => {
    const el = document.createElement('video'); el.muted = true; el.preload = 'auto'; el.src = URL.createObjectURL(file)
    el.onerror = () => failed(new Error('This file cannot be played. Use an MP4 or WebM video.'))
    el.onloadedmetadata = () => { el.currentTime = el.duration * 0.4 }
    el.onseeked = () => {
      const canvas = document.createElement('canvas'); canvas.width = el.videoWidth; canvas.height = el.videoHeight
      canvas.getContext('2d').drawImage(el, 0, 0)
      canvas.toBlob((picture) => done({ seconds: el.duration, picture }), 'image/jpeg', 0.85)
    }
  })
}

function questionsEditor(questions) {
  const list = structuredClone(questions); const host = h('div')
  const text = (object, key, label) => h('input', { value: object[key]?.en ?? '', placeholder: label, 'aria-label': label, oninput: (e) => { object[key] = { ...object[key], en: e.target.value } } })
  const spanish = (object, key, label) => h('input', { value: object[key]?.es ?? '', placeholder: `${label} (Spanish)`, 'aria-label': `${label} in Spanish`, oninput: (e) => { object[key] = { ...object[key], es: e.target.value } } })
  const draw = () => host.replaceChildren(
    ...list.map((q, i) => h('fieldset', h('legend', `Question ${i + 1}`), text(q, 'q', 'Question'), spanish(q, 'q', 'Question'),
      q.a.map((a, j) => h('div.answer-edit', h('label.inline', h('input', { type: 'radio', name: `right${i}`, checked: Boolean(a.ok), onchange: () => q.a.forEach((other, k) => { if (k === j) other.ok = 1; else delete other.ok }) }), ' Right'), text(a, 't', 'Answer'), spanish(a, 't', 'Answer'), text(a, 'why', 'Why'), spanish(a, 'why', 'Why'))),
      h('button.link', { type: 'button', onclick: () => { q.a.push({ t: {} }); draw() } }, 'Add an answer'), h('button.link.danger', { type: 'button', onclick: () => { list.splice(i, 1); draw() } }, 'Remove this question'))),
    h('button.btn.plain', { type: 'button', onclick: () => { list.push({ q: {}, a: [{ ok: 1, t: {} }, { t: {} }] }); draw() } }, 'Add a question'))
  draw()
  return { node: host, value: () => list }
}

export function editVideo(id) {
  const v = id ? video(id) : null
  const code = input(id, { required: true, readonly: Boolean(id), pattern: '[A-Za-z0-9][A-Za-z0-9\\-]{0,60}' })
  const title = input(v?.title, { required: true }); const description = area(v?.description, 2)
  const file = h('input', { type: 'file', accept: 'video/mp4,video/webm' }); const cover = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp' }); const captions = h('input', { type: 'file', accept: '.vtt,text/vtt' })
  const words = area(v?.captions, 5); const roles = rolePicker(v?.roles ?? [])
  const outcomes = both('What people will be able to do', v?.outcomes); const steps = both('Steps', v?.steps); const questions = questionsEditor(v?.questions ?? [])
  const practice = area(JSON.stringify(v?.practice ?? [], null, 2), 5)
  const hidden = h('input', { type: 'checkbox', checked: v?.hidden ?? false }); const again = h('input', { type: 'checkbox' }); const welcome = h('input', { type: 'checkbox', checked: v?.welcome ?? false })
  dialog(id ? 'Edit this video' : 'Add a video', [
    id ? null : field('Short code for its address', code, 'Letters, numbers and dashes. It cannot be changed later.'),
    field('Title', title), field('Short description', description),
    field(id ? 'Replace the video file' : 'Video file', file, 'MP4 or WebM.'), field('Cover picture', cover, 'Leave empty to take one from the video.'), field('Captions file', captions, '.vtt'), field('Captions', words),
    roles.node, outcomes.node, steps.node, h('h3', 'Quiz'), questions.node,
    h('details', h('summary', 'Practice exercises (advanced)'), practice),
    h('label.inline', hidden, ' Hide from staff'), h('label.inline', welcome, ' Show on the home page as the welcome video'),
    id ? h('label.inline', again, ' This changes what people must know: ask everyone to take it again') : null,
  ], async () => {
    let { video: videoKey = '', posterKey = '', seconds = 0 } = v ?? {}
    if (!id && video(code.value)) throw new Error('A video with this code already exists.')
    if (file.files[0]) {
      toast('Uploading the video. Keep this window open.')
      const found = await read(file.files[0])
      videoKey = await upload(file.files[0]); seconds = found.seconds
      posterKey = await upload(found.picture, 'image/jpeg')
    }
    if (cover.files[0]) posterKey = await upload(cover.files[0])
    if (!videoKey) throw new Error('Choose a video file.')
    let exercises
    try { exercises = JSON.parse(practice.value || '[]') } catch { throw new Error('The practice exercises are not written correctly. Undo your change to them.') }
    await api(`/admin/videos/${code.value}`, { method: 'PUT', body: {
      title: title.value, description: description.value, section: v?.section ?? '', roles: roles.value(), version: (v?.version ?? 1) + (again.checked ? 1 : 0), hidden: hidden.checked, welcome: welcome.checked,
      seconds, extraFor: v?.extraFor ?? null, video: videoKey, poster: posterKey, captions: captions.files[0] ? await captions.files[0].text() : words.value,
      outcomes: outcomes.value(), steps: steps.value(), practice: exercises, questions: questions.value() } })
  }, id ? () => api(`/admin/videos/${id}`, { method: 'DELETE' }) : null)
}

/** An ordered list of videos: move, remove, add. */
function lessonList(ids) {
  const list = [...ids]; const host = h('div')
  const move = (i, by) => { const [x] = list.splice(i, 1); list.splice(i + by, 0, x); draw() }
  const draw = () => host.replaceChildren(
    h('ol.order', list.map((id, i) => h('li', h('span', video(id)?.title ?? id), h('button', { type: 'button', 'aria-label': 'Move up', disabled: i === 0, onclick: () => move(i, -1) }, '↑'), h('button', { type: 'button', 'aria-label': 'Move down', disabled: i === list.length - 1, onclick: () => move(i, 1) }, '↓'), h('button', { type: 'button', 'aria-label': 'Remove', onclick: () => { list.splice(i, 1); draw() } }, '×')))),
    h('select', { 'aria-label': 'Add a video', onchange: (e) => { if (e.target.value) { list.push(e.target.value); draw() } } }, h('option', { value: '' }, 'Add a video…'), state.lib.videos.filter((v) => !list.includes(v.id)).map((v) => h('option', { value: v.id }, `${v.title} (${v.id})`))))
  draw()
  return { node: host, value: () => list }
}

export function editSet(id, kind) {
  const s = id ? set(id) : { kind, title: '', description: '', roles: [], lessons: [], steps: [{ title: '', lessons: [] }] }
  const name = s.kind === 'path' ? 'learning path' : 'course'
  const code = input(id, { required: true, readonly: Boolean(id), pattern: '[A-Za-z0-9][A-Za-z0-9\\-]{0,60}' })
  const title = input(s.title, { required: true }); const description = area(s.description, 2); const roles = rolePicker(s.roles)
  let body; let lessons
  if (s.kind === 'course') { lessons = lessonList(s.lessons); body = h('fieldset', h('legend', 'Lessons'), lessons.node) }
  else {
    const steps = s.steps.map((step) => ({ title: input(step.title, { 'aria-label': 'Name of the group' }), lessons: lessonList(step.lessons) }))
    const host = h('div')
    const draw = () => host.replaceChildren(...steps.map((step, i) => h('fieldset', h('legend', `Group ${i + 1}`), step.title, step.lessons.node, h('button.link.danger', { type: 'button', onclick: () => { steps.splice(i, 1); draw() } }, 'Remove this group'))),
      h('button.btn.plain', { type: 'button', onclick: () => { steps.push({ title: input('', { 'aria-label': 'Name of the group' }), lessons: lessonList([]) }); draw() } }, 'Add a group'))
    draw(); body = host
    lessons = { value: () => steps.map((step) => ({ title: step.title.value, lessons: step.lessons.value() })) }
  }
  dialog(id ? `Edit this ${name}` : `Add a ${name}`, [id ? null : field('Short code for its address', code, 'Letters, numbers and dashes.'), field('Title', title), field('Description', description), roles.node, body], async () => {
    if (!id && set(code.value)) throw new Error('This code is already used.')
    await api(`/admin/sets/${code.value}`, { method: 'PUT', body: { kind: s.kind, title: title.value, description: description.value, roles: roles.value(), ...(s.kind === 'course' ? { lessons: lessons.value() } : { steps: lessons.value() }) } })
  }, id ? () => api(`/admin/sets/${id}`, { method: 'DELETE' }) : null)
}

export function managePage() {
  const people = h('div', h('p', 'Loading…'))
  const table = (rows) => h('div.scroll', h('table',
    h('thead', h('tr', ['Person', 'Agency', 'Videos watched', 'Lessons finished', 'Last seen'].map((c) => h('th', c)))),
    h('tbody', rows.map((p) => h('tr',
      h('td', p.name, h('br'), h('span.small', p.email)), h('td', p.agencies ?? 'SupportSync'), h('td', String(p.watched)), h('td', String(p.finished)), h('td', new Date(p.last_at).toLocaleDateString()))))))
  api('/admin/people').then((r) => people.replaceChildren(r.people.length ? table(r.people) : h('p', 'Nobody has watched anything yet.'))).catch((e) => people.replaceChildren(h('p', e.message)))
  const move = (list, i, by) => attempt(async () => { const ids = list.map((s) => s.id); const [x] = ids.splice(i, 1); ids.splice(i + by, 0, x); await api('/admin/order', { method: 'PUT', body: { ids } }); await reload(); refresh() })
  const group = (kind, name) => { const list = sets(kind); return h('section', h('h2', `${name}s`), h('button.btn', { type: 'button', onclick: () => editSet(null, kind) }, `Add a ${name.toLowerCase()}`),
    h('ul.rows', list.map((s, i) => h('li', h('a', { href: setHref(s) }, s.title), h('span', h('button', { type: 'button', 'aria-label': `Move ${s.title} up`, disabled: i === 0, onclick: () => move(list, i, -1) }, '↑'), h('button', { type: 'button', 'aria-label': `Move ${s.title} down`, disabled: i === list.length - 1, onclick: () => move(list, i, 1) }, '↓'), h('button.link', { type: 'button', onclick: () => editSet(s.id) }, 'Edit')))))) }
  const rows = h('ul.rows'); const show = (text) => rows.replaceChildren(...state.lib.videos.filter((v) => `${v.id} ${v.title}`.toLowerCase().includes(text.toLowerCase())).map((v) => h('li', h('a', { href: lessonHref(v.id) }, v.title, h('span.small', ` ${v.id} · ${span(Math.max(1, Math.round(v.seconds / 60)))}${v.hidden ? ' · hidden' : ''}`)), h('button.link', { type: 'button', onclick: () => editVideo(v.id) }, 'Edit'))))
  show('')
  return h('main#main.wrap', h('h1', 'Manage content'), h('p.lead', 'Add, edit and arrange videos, courses and learning paths.'),
    h('section', h('h2', 'Learner progress'), people),
    h('section', h('h2', 'Videos'), h('button.btn', { type: 'button', onclick: () => editVideo(null) }, 'Add a video'), h('input.search', { type: 'search', placeholder: 'Find a video', 'aria-label': 'Find a video', oninput: (e) => show(e.target.value) }), rows),
    group('path', 'Learning path'), group('course', 'Course'))
}
