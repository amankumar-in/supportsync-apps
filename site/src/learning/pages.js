// Home, catalog, a learning path or course, the person's own progress and the certificate.
import { state, h, video, set, sets, lessonsOf, progressOf, status, STATUS, doneCount, nextIn, recent, recordOf, dot, bar, minutes, span, lessonHref, setHref, go } from './core.js'
import { editButton, editSet } from './edit.js'
import { lessonPage } from './lesson.js'

const TYPE = { path: 'Learning path', course: 'Course', lesson: 'Lesson' }
const roleNames = (roles) => roles.map((r) => state.lib.roles?.[r] ?? ROLES[r] ?? r)
export const ROLES = { LCM: 'Lead Care Manager', OUT: 'Outreach, community or caseworker', INT: 'Intake and office', RN: 'Nurse (RN)', SUP: 'Clinical supervisor', BIL: 'Billing', DIR: 'Director and compliance', ADM: 'System administrator', THR: 'Therapist or trainee', INS: 'Class instructor' }

// Each path and course card shows the picture of one of its own videos: the one fewest others share, and never one already shown.
function pictures() {
  const shared = new Map()
  for (const s of state.lib.sets) for (const id of lessonsOf(s)) shared.set(id, (shared.get(id) ?? 0) + 1)
  const chosen = new Map(); const used = new Set()
  for (const s of state.lib.sets) {
    const ids = lessonsOf(s).filter((id) => video(id).poster).sort((a, b) => shared.get(a) - shared.get(b))
    const id = ids.find((x) => !used.has(x)) ?? ids[0]
    if (id) { used.add(id); chosen.set(s.id, video(id).poster) }
  }
  return chosen
}
const cover = (s) => { const src = pictures().get(s.id); return src ? h('img.cover-image', { src, alt: '', loading: 'lazy' }) : h(`div.cover.${s.kind}`) }

function card(s) {
  const ids = lessonsOf(s); const done = doneCount(ids)
  return h('a.card', { href: setHref(s) }, cover(s), h('div.card-body',
    h('p.meta', h('span.badge', span(minutes(ids))), h('span.badge', TYPE[s.kind])),
    h('h3', s.title), h('p.small', s.description), done ? [bar(done, ids.length), h('p.small', `${done} of ${ids.length} finished`)] : h('p.small', `${ids.length} lessons`)))
}
function lessonCard(id) {
  const v = video(id)
  return h('a.card', { href: lessonHref(id) }, v.poster ? h('img.cover-image', { src: v.poster, alt: '', loading: 'lazy' }) : h('div.cover'), h('div.card-body',
    h('p.meta', h('span.badge', span(Math.max(1, Math.round(v.seconds / 60)))), status(id) === 'new' ? null : h(`span.badge.${status(id)}`, STATUS[status(id)]), v.hidden ? h('span.badge.changed', 'Hidden') : null),
    h('h3', v.title), h('p.small', v.description)))
}

function home() {
  const welcome = state.lib.videos.find((v) => v.welcome && !v.hidden)
  const going = recent().slice(0, 3)
  const role = localStorage.getItem('learning.role') ?? ''
  const paths = sets('path')
  const mine = paths.filter((p) => p.id === 'quick-tour' || (role && p.roles.length === 1 && p.roles[0] === role))
  return h('main#main',
    h('header.hero', h('div.wrap.hero-row',
      h('div', h('h1', 'Build skills to work smarter'), h('p.lead', `Welcome, ${state.lib.me.name.split(' ')[0]}. Learn Support Sync quickly, build confidence and keep track of your progress.`),
        h('p', h('label', 'Your role ', h('select', { onchange: (e) => { localStorage.setItem('learning.role', e.target.value); go('/learning/', true) } }, h('option', { value: '' }, 'Choose your role'), Object.entries(ROLES).map(([code, name]) => h('option', { value: code, selected: code === role }, name))))),
        h('a.btn', { href: '/learning/catalog' }, 'Browse the full learning catalog')),
      welcome ? h('a.welcome', { href: lessonHref(welcome.id) }, h('img', { src: welcome.poster, alt: '' }), h('span', `▶ ${welcome.title}`)) : null)),
    h('div.wrap',
      going.length ? h('section', h('h2', 'Continue learning'), h('div.cards', going.map(lessonCard))) : null,
      h('section', h('h2', role ? 'Recommended for you' : 'Learning paths'), h('div.cards', (role ? mine : paths).map(card))),
      role ? h('section', h('h2', 'All learning paths'), h('div.cards', paths.filter((p) => !mine.includes(p)).map(card))) : null,
      h('section', h('h2', 'Courses'), h('div.cards', sets('course').map(card)))))
}

const filters = { text: '', type: '', length: '', role: '' }
function catalog() {
  const results = h('div.cards'); const count = h('p.small', { role: 'status' })
  const fits = (m) => !filters.length || (filters.length === 'short' ? m < 30 : filters.length === 'middle' ? m >= 30 && m <= 60 : m > 60)
  const show = () => {
    const text = filters.text.trim().toLowerCase()
    const found = (x) => !text || `${x.title} ${x.description}`.toLowerCase().includes(text)
    const groups = state.lib.sets.filter((s) => (!filters.type || filters.type === s.kind) && found(s) && fits(minutes(lessonsOf(s))) && (!filters.role || !s.roles.length || s.roles.includes(filters.role)))
    const lessons = filters.type === 'lesson' || (!filters.type && text) ? state.lib.videos.filter((v) => found(v) && fits(Math.round(v.seconds / 60)) && (!filters.role || v.roles.includes(filters.role))) : []
    results.replaceChildren(...groups.map(card), ...lessons.map((v) => lessonCard(v.id)))
    count.textContent = `${results.childElementCount} results`
  }
  const choose = (label, key, options) => h('fieldset', h('legend', label), [['', 'All'], ...options].map(([value, name]) => h('label.answer', h('input', { type: 'radio', name: key, checked: filters[key] === value, onchange: () => { filters[key] = value; show() } }), h('span', name))))
  show()
  return h('main#main.wrap.catalog',
    h('aside', h('input.search', { type: 'search', placeholder: 'Search catalog', 'aria-label': 'Search catalog', value: filters.text, oninput: (e) => { filters.text = e.target.value; show() } }),
      h('p', h('b', 'Filter by')),
      choose('Type', 'type', [['path', 'Learning path'], ['course', 'Course'], ['lesson', 'Lesson']]),
      choose('Duration', 'length', [['short', 'Less than 30 min'], ['middle', '30 min to 1 hour'], ['long', 'More than 1 hour']]),
      choose('Role', 'role', Object.entries(ROLES))),
    h('div', h('h1', 'Learning catalog'), count, results))
}

const courseComplete = (s) => { const ids = lessonsOf(s); return ids.length > 0 && doneCount(ids) === ids.length }

function setPage(id) {
  const s = set(id)
  if (!s) return h('main#main.wrap', h('h1', 'This page is not available'), h('p', h('a.link', { href: '/learning/catalog' }, 'Look in the catalog')))
  const ids = lessonsOf(s); const done = doneCount(ids)
  const steps = s.kind === 'path' ? s.steps : [{ title: s.title, lessons: s.lessons }]
  return h('main#main',
    h(`div.band.${s.kind}`),
    h('div.wrap.path', h('div',
      h('p.eyebrow', TYPE[s.kind]), h('h1', s.title), h('p.lead', s.description), editButton(() => editSet(s.id)),
      h('h2', s.kind === 'path' ? 'Courses list' : 'Lessons list'),
      steps.map((step) => {
        const lessons = step.lessons.filter((l) => ids.includes(l))
        return lessons.length ? h('details.course', { open: s.kind === 'course' || lessons.includes(nextIn(ids)) },
          h('summary', h('span.small', span(minutes(lessons))), h('b', step.title), h('span.small', `${doneCount(lessons)} of ${lessons.length} finished`)),
          h('ol', lessons.map((l) => h('li', h('a', { href: lessonHref(l, s.id) }, dot(l), h('span', video(l).title), h('em', span(Math.max(1, Math.round(video(l).seconds / 60))))))))) : null
      })),
      h('aside.summary',
        s.roles.length ? [h('p', h('b', `This ${TYPE[s.kind].toLowerCase()} is for:`)), h('ul.points', roleNames(s.roles).map((r) => h('li', r)))] : null,
        h('p', h('span.small', 'Duration '), h('span.badge', span(minutes(ids)))),
        h('p.small', `Progress ${ids.length ? Math.round((100 * done) / ids.length) : 0}%`), bar(done, ids.length),
        ids.length ? h('a.btn.wide', { href: lessonHref(nextIn(ids), s.id) }, done === ids.length ? 'Watch again' : done || ids.some(progressOf) ? 'Continue' : `Start ${TYPE[s.kind].toLowerCase()}`) : null,
        courseComplete(s) ? h('a.link', { href: `/learning/certificate/${s.id}` }, 'View your certificate') : null)))
}

function progressPage() {
  const complete = state.lib.sets.filter(courseComplete)
  const going = recent()
  const finished = state.lib.videos.filter((v) => recordOf(v.id))
  const changed = state.lib.videos.filter((v) => status(v.id) === 'changed')
  return h('main#main.wrap', h('h1', 'My progress'),
    h('p.lead', `${finished.length} of ${state.lib.videos.filter((v) => !v.hidden).length} lessons finished.`),
    changed.length ? h('section', h('h2', 'Changed, take again'), h('div.cards', changed.map((v) => lessonCard(v.id)))) : null,
    h('section', h('h2', 'Certificates'), complete.length ? h('ul.points', complete.map((s) => h('li', h('a.link', { href: `/learning/certificate/${s.id}` }, `${s.title} (${TYPE[s.kind].toLowerCase()})`)))) : h('p', 'Finish every lesson of a course to get its certificate.')),
    h('section', h('h2', 'In progress'), going.length ? h('div.cards', going.map(lessonCard)) : h('p', 'Nothing is started.')),
    h('section', h('h2', 'Finished'), finished.length ? h('ul.rows', finished.map((v) => h('li', h('a', { href: lessonHref(v.id) }, v.title), h('span.small', new Date(recordOf(v.id).at).toLocaleDateString())))) : h('p', 'Nothing is finished yet.')))
}

function certificate(id) {
  const s = set(id)
  if (!s || !courseComplete(s)) return h('main#main.wrap', h('h1', 'No certificate yet'), h('p', h('a.link', { href: '/learning/progress' }, 'Go to my progress')))
  const when = lessonsOf(s).map((l) => recordOf(l).at).sort().at(-1)
  return h('main#main.wrap', h('div.certificate', h('p.eyebrow', 'SupportSync Learning'), h('h1', state.lib.me.name), h('p', `finished the ${TYPE[s.kind].toLowerCase()}`), h('h2', s.title),
    h('p', new Date(when).toLocaleDateString(undefined, { dateStyle: 'long' })), h('p.small', 'This records lessons finished in Support Sync. It is not a license or a legal training certificate.')),
    h('p', h('button.btn', { type: 'button', onclick: () => window.print() }, 'Print or save as PDF')))
}

export function page(path) {
  const [, , section, id] = path.split('/')
  if (!section) return home()
  if (section === 'catalog') return catalog()
  if (section === 'progress') return progressPage()
  if ((section === 'path' || section === 'course') && id) return setPage(id)
  if (section === 'lesson' && id) return lessonPage(id)
  if (section === 'certificate' && id) return certificate(id)
  return h('main#main.wrap', h('h1', 'Page not found'), h('p', h('a.link', { href: '/learning/' }, 'Go to Learning')))
}
