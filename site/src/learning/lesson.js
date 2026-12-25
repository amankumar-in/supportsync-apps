// One lesson: the outline on the left, then the video, the steps, the practice and the questions.
import { state, h, rich, api, video, set, lessonsOf, progressOf, setProgress, addRecord, status, STATUS, doneCount, dot, span, clock, lessonHref, setHref, go, refresh, whenLeaving, toast, attempt, bar } from './core.js'
import { editButton, editVideo } from './edit.js'

let language = localStorage.getItem('learning.language') ?? 'en'
const say = (text) => text?.[language] ?? text?.en ?? ''
const list = (text) => text?.[language] ?? text?.en ?? []

function contextOf(id) {
  const asked = set(new URLSearchParams(location.search).get('in') ?? '')
  if (asked && lessonsOf(asked).includes(id)) return asked
  return state.lib.sets.find((s) => s.kind === 'course' && lessonsOf(s).includes(id)) ?? null
}

function outline(context, id) {
  if (!context) return null
  const ids = lessonsOf(context)
  const steps = context.kind === 'path' ? context.steps : [{ title: context.title, lessons: context.lessons }]
  return h('nav.outline', { 'aria-label': 'Lessons' },
    h('p.eyebrow', context.kind === 'path' ? 'Learning path' : 'Course'),
    h('a.outline-title', { href: setHref(context) }, context.title),
    bar(doneCount(ids), ids.length), h('p.small', `${doneCount(ids)} of ${ids.length} finished`),
    steps.map((step) => {
      const lessons = step.lessons.filter((l) => ids.includes(l))
      return lessons.length ? h('details', { open: lessons.includes(id) }, h('summary', step.title),
        h('ol', lessons.map((l) => h('li', h('a', { href: lessonHref(l, context.id), 'aria-current': l === id ? 'page' : null }, dot(l), h('span', video(l).title), h('em', span(Math.max(1, Math.round(video(l).seconds / 60))))))))) : null
    }))
}

/** The player. Only time that was really played is counted; dragging ahead adds nothing. */
function player(v, after, autoplay) {
  const el = h('video', { controls: true, playsinline: true, preload: 'metadata', poster: v.poster, 'aria-label': v.title })
  if (v.captions) el.append(h('track', { kind: 'captions', srclang: 'en', label: 'English', default: true, src: URL.createObjectURL(new Blob([v.captions], { type: 'text/vtt' })) }))
  let pieces = []; let from = null; let last = null; let saved = Date.now()
  // What has played so far is put aside and counting goes on from there. A jump starts counting anew.
  const keep = () => { if (from !== null && last > from) { pieces.push([from, last]); from = last } }
  const jump = () => { keep(); from = last = null }
  const save = async (keepalive) => {
    keep(); saved = Date.now(); if (!pieces.length) return
    const played = pieces; pieces = []
    try {
      const answer = await api(`/videos/${v.id}/progress`, { method: 'PUT', keepalive, body: { position: el.currentTime, played } })
      const before = status(v.id)
      setProgress(v.id, { position: el.currentTime, watched: answer.watched }); if (answer.finished) addRecord(v.id)
      if (status(v.id) !== before) after(status(v.id))
    } catch (error) { pieces = [...played, ...pieces]; if (error.status === 401 || error.status === 423) toast('Your sign-in ended, so progress is not being saved. Reload the page.') }
  }
  el.addEventListener('timeupdate', () => {
    if (el.seeking) return
    const now = el.currentTime
    if (from !== null && now >= last && now - last < 1.5 * el.playbackRate + 0.5) last = now
    else { jump(); from = last = now }
    if (Date.now() - saved > 10_000) save()
  })
  for (const event of ['pause', 'seeking', 'ended']) el.addEventListener(event, () => (event === 'seeking' ? jump() : save()))
  const hide = () => save(true)
  window.addEventListener('pagehide', hide)
  whenLeaving(() => { window.removeEventListener('pagehide', hide); save(true); el.pause() })
  api(`/videos/${v.id}/play`).then(({ url }) => {
    el.src = url
    el.addEventListener('loadedmetadata', () => {
      const at = progressOf(v.id)?.position ?? 0
      if (at > 3 && at < v.seconds - 5 && !autoplay) el.currentTime = at
      if (autoplay) el.play().catch(() => {})
    }, { once: true })
  }).catch((error) => toast(error.message))
  return el
}

const speed = (el) => h('label.inline', 'Speed ', h('select', { onchange: (e) => { el.playbackRate = Number(e.target.value) } },
  [0.75, 1, 1.25, 1.5, 2].map((s) => h('option', { value: s, selected: s === 1 }, `${s}×`))))

function practice(items) {
  if (!items.length) return null
  return h('section', h('h2', 'Practice'), h('p.small', 'These exercises use made-up people. Nothing here touches real records.'), items.map((item, n) => {
    const note = h('p.feedback', { role: 'status' })
    const judge = (ok) => { note.textContent = ok ? 'Right.' : `Not that one. ${item.hint ?? ''}`; note.className = `feedback ${ok ? 'right' : 'wrong'}` }
    const pick = (label, ok, cls = 'button.choice') => h(cls, { type: 'button', onclick: () => judge(ok) }, label)
    const ui = item.ui ?? {}
    let body = null
    if (ui.kind === 'folder') body = h('div.sheet', h('p.sheet-title', ui.name), ui.items.map(([name, date, ok]) => h('button.row', { type: 'button', onclick: () => judge(ok) }, h('span', name), h('em', date))))
    else if (ui.kind === 'table') body = h('div.scroll', h('table', h('thead', h('tr', ui.cols.map((c) => h('th', c)))), h('tbody', ui.rows.map(([cells, ok]) => h('tr', cells.map((c, i) => h('td', i ? c || '—' : pick(c, ok, 'button.link'))))))))
    else if (ui.kind === 'buttons') body = h('div.sheet', h('p.sheet-title', ui.title), h('p.small', ui.sub), h('div.choices', ui.items.map(([label, ok]) => pick(label, ok))))
    else if (ui.kind === 'say') body = h('div.choices.column', ui.items.map(([label, ok]) => pick(label, ok)))
    else if (ui.kind === 'tabs') body = h('div.sheet', h('p.sheet-title', ui.name), h('div.choices', ui.items.map(([label, ok]) => pick(label, ok))))
    else if (ui.kind === 'compare') body = h('div', h('div.compare', [ui.left, ui.right].map(([title, rows]) => h('div.sheet', h('p.sheet-title', title), h('dl', rows.map(([k, val]) => [h('dt', k), h('dd', val)]))))), h('div.choices', ui.buttons.map(([label, ok]) => pick(label, ok))))
    else if (ui.kind === 'form') {
      const chosen = ui.fields.map(() => null)
      body = h('form.sheet', { onsubmit: (e) => { e.preventDefault(); judge(ui.fields.every(([, , right], i) => chosen[i] === right)) } }, h('p.sheet-title', ui.title),
        ui.fields.map(([label, options], i) => h('fieldset', h('legend', label), options.map((o, j) => h('label.inline', h('input', { type: 'radio', name: `p${n}f${i}`, onchange: () => { chosen[i] = j } }), ' ', o)))),
        h('button.btn', ui.button))
    }
    return h('div.exercise', h('p', h('b', `${n + 1}. `), item.say), body, note)
  }))
}

function quiz(v) {
  if (!v.questions.length) return null
  const answers = v.questions.map(() => null)
  const out = h('div', { role: 'status' })
  const blocks = v.questions.map((question, i) => h('fieldset.question', h('legend', `${i + 1}. ${say(question.q)}`), question.a.map((a, j) => h('label.answer', h('input', { type: 'radio', name: `q${i}`, onchange: () => { answers[i] = j } }), h('span', say(a.t)))), h('p.feedback')))
  return h('section#quiz', h('h2', 'Quiz'),
    progressOf(v.id)?.quiz ? h('p.feedback.right', 'You answered these correctly. You can try them again.') : h('p.small', 'Answer every question correctly to finish the lesson.'),
    h('form', {
      onsubmit: (e) => {
        e.preventDefault()
        if (answers.includes(null)) return toast('Answer every question first.')
        attempt(async () => {
          const result = await api(`/videos/${v.id}/quiz`, { method: 'POST', body: { answers } })
          result.results.forEach((r, i) => { const note = blocks[i].querySelector('.feedback'); note.textContent = say(r.why) || (r.right ? 'Right.' : 'Not that one.'); note.className = `feedback ${r.right ? 'right' : 'wrong'}` })
          if (result.passed) setProgress(v.id, { quiz: true })
          if (result.finished) addRecord(v.id)
          out.textContent = !result.passed ? 'Some answers need another look.' : result.finished ? 'All correct. Lesson finished.' : 'All correct. Watch the video to finish the lesson.'
        })
      },
    }, blocks, h('button.btn', 'Check my answers')), out)
}

export function lessonPage(id) {
  const v = video(id)
  if (!v) return h('main#main.wrap', h('h1', 'This lesson is not available'), h('p', h('a.link', { href: '/learning/catalog' }, 'Look in the catalog')))
  const context = contextOf(id)
  const ids = context ? lessonsOf(context) : [id]
  const next = ids[ids.indexOf(id) + 1]
  const autoplay = sessionStorage.getItem('learning.playall') === id; sessionStorage.removeItem('learning.playall')
  const playAll = localStorage.getItem('learning.autonext') === 'yes'
  const badge = h(`span.badge.${status(id)}`, STATUS[status(id)])
  const side = h('aside', outline(context, id))
  const el = player(v, () => { badge.textContent = STATUS[status(id)]; badge.className = `badge ${status(id)}`; side.replaceChildren(outline(context, id) ?? '') }, autoplay)
  const after = h('div.after', { hidden: true })
  el.addEventListener('ended', () => {
    if (!next) return
    if (playAll) { sessionStorage.setItem('learning.playall', next); return go(lessonHref(next, context.id)) }
    after.hidden = false; after.replaceChildren(h('p.small', 'Watch next'), h('a.btn', { href: lessonHref(next, context.id) }, video(next).title))
  })
  const deeper = state.lib.videos.filter((x) => x.extraFor === id && !x.hidden)
  const languages = v.steps || v.questions.length ? h('div.languages', { role: 'group', 'aria-label': 'Language of the written parts' }, [['en', 'English'], ['es', 'Español']].map(([code, name]) => h('button', { type: 'button', 'aria-pressed': String(language === code), onclick: () => { language = code; localStorage.setItem('learning.language', code); refresh() } }, name))) : null
  return h('div.lesson', side, h('main#main',
    context ? h('p.crumbs', h('a', { href: setHref(context) }, context.title), ' / ') : null,
    h('h1', v.title),
    h('p.meta', h('span.badge', clock(v.seconds)), badge, v.hidden ? h('span.badge.changed', 'Hidden from staff') : null, editButton(() => editVideo(id))),
    h('p.lead', v.description),
    v.outcomes ? [h('p', h('b', 'By the end of this lesson, you’ll be able to:')), h('ul.points', list(v.outcomes).map((o) => h('li', rich(o))))] : null,
    el,
    h('div.tools', speed(el), context && ids.length > 1 ? h('label.inline', h('input', { type: 'checkbox', checked: playAll, onchange: (e) => { localStorage.setItem('learning.autonext', e.target.checked ? 'yes' : 'no'); refresh() } }), ' Play all: start the next video by itself') : null,
      h('button.link', { type: 'button', onclick: () => window.print() }, 'Print this lesson')),
    after,
    deeper.length ? h('section', h('h2', 'Learn more'), h('ul.points', deeper.map((d) => h('li', h('a.link', { href: lessonHref(d.id) }, d.title))))) : null,
    languages,
    v.steps ? h('section', h('h2', 'Steps'), h('ol.steps', list(v.steps).map((s) => h('li', rich(s))))) : null,
    practice(v.practice), quiz(v),
    v.captions ? h('details.words', h('summary', 'Transcript'), h('p', v.captions.split(/\r?\n\r?\n/).map((block) => block.split(/\r?\n/).filter((l) => l && !l.includes('-->') && !/^(WEBVTT|\d+$)/.test(l)).join(' ')).filter(Boolean).join(' '))) : null,
    h('div.pager', next ? h('a.btn', { href: lessonHref(next, context.id) }, 'Next lesson') : context ? h('a.btn', { href: setHref(context) }, `Back to ${context.title}`) : null)))
}
