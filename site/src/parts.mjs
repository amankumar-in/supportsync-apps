// The sections that several pages share, and the small product pieces drawn in HTML. All people in them are invented.
export const i = (name) => `{{i:${name}}}`
export const tag = (color, text) => `<span class="tag tag-${color}">${text}</span>`
export const av = (n, initials) => `<i class="av av${n}">${initials}</i>`
export const ticks = (list) => `<ul class="ticks">${list.map((t) => `<li>${i('check')}${t}</li>`).join('')}</ul>`
export const photo = (name, alt, height, sizes = '(max-width: 900px) 100vw, 640px', extra = 'loading="lazy"') =>
  `<img src="/img/${name}-1300.webp" srcset="/img/${name}-760.webp 760w, /img/${name}-1300.webp 1300w" sizes="${sizes}" width="1300" height="${height}" alt="${alt}" ${extra}>`

/** A white card on a tinted bed. `shape` says which corner is the large one: tl, tr, bl or br. */
export const bed = (color, shape, inner) => `<div class="bed bed-${color} bed-${shape} ui" aria-hidden="true">${inner}</div>`
export const card = (title, side, inner, foot = '') =>
  `<div class="pc"><div class="ui-row pc-head"><h4>${title}</h4>${side.startsWith('<') ? side : `<small>${side}</small>`}</div>${inner}${foot ? `<div class="pc-foot">${foot}</div>` : ''}</div>`
/** Rows of a list: [icon or avatar, name, line under it, what stands on the right]. */
export const rows = (list) => `<div class="rws">${list.map(([lead, name, line, end = '']) => `<div class="rw">${lead}<p><b>${name}</b>${line ? `<small>${line}</small>` : ''}</p>${end}</div>`).join('')}</div>`
export const dot = (icon, color = '') => `<span class="rw-dot ${color}">${i(icon)}</span>`
/** Dated steps on a line: [state done|now|next, name, line, right]. */
export const line = (list) => `<ol class="line">${list.map(([state, name, text, end = '']) => `<li class="${state}"><span>${state === 'done' ? i('check') : ''}</span><p><b>${name}</b><small>${text}</small></p>${end}</li>`).join('')}</ol>`

export const actions = (white) => `<div class="actions"><a class="btn ${white ? 'btn-white' : 'btn-solid'}" href="/book-a-demo/">Book a demo</a><a class="btn btn-line" href="/contact/">Contact us</a></div>`

export const hero = ({ tone, kicker, h1, lead, art }) => `<section class="ph ph-${tone}">
  <div class="wrap ph-row">
    <div class="ph-text"><p class="kicker">${kicker}</p><h1>${h1}</h1><p class="lead">${lead}</p>${actions()}</div>
    <div class="ph-art">${art}</div>
  </div>
</section>`

export const caps = (h2, list) => `<section class="caps">
  <div class="wrap">
    <h2>${h2}</h2>
    <div class="caps-grid">${list.map(([icon, name, text]) => `<div>${i(icon)}<h3>${name}</h3><p>${text}</p></div>`).join('')}</div>
  </div>
</section>`

export const deep = ({ h2, text, list, art, flip, tone = 'plain' }) => `<section class="deep deep-${tone}">
  <div class="wrap split${flip ? ' split-flip' : ''}">
    <div class="split-text"><h2>${h2}</h2><p class="body">${text}</p>${list ? ticks(list) : ''}</div>
    <div>${art}</div>
  </div>
</section>`

export const steps = (h2, text, list) => `<section class="start start-${list.length}">
  <div class="wrap">
    <div class="start-top"><h2>${h2}</h2>${text ? `<p class="body">${text}</p>` : ''}</div>
    <ol>${list.map(([name, about]) => `<li><h3>${name}</h3><p>${about}</p></li>`).join('')}</ol>
  </div>
</section>`

export const faq = (list, h2 = 'Frequently asked questions') => `<section class="faq">
  <div class="wrap faq-row">
    <h2>${h2}</h2>
    <div>${list.map(([q, a], n) => `<details${n ? '' : ' open'}><summary>${q}${i('plus')}</summary><p>${a}</p></details>`).join('')}</div>
  </div>
</section>`

export const related = (h2, list) => `<section class="rel">
  <div class="wrap">
    <h2>${h2}</h2>
    <div class="rel-grid">${list.map(([href, icon, name, text]) => `<a href="${href}">${i(icon)}<h3>${name}</h3><p>${text}</p><span>Learn more${i('arrow-right')}</span></a>`).join('')}</div>
  </div>
</section>`

export const last = (h2, text) => `<section class="last last-plain">
  <div class="wrap">
    <div><h2>${h2}</h2><p class="lead">${text}</p></div>
    ${actions(true)}
  </div>
</section>`

/** A plain text page: privacy, terms, accessibility. */
export const text = ({ h1, lead, parts }) => `<section class="txt">
  <div class="wrap txt-row">
    <div class="txt-head"><h1>${h1}</h1>${lead ? `<p class="lead">${lead}</p>` : ''}</div>
    <div class="txt-body">${parts.map(([name, body]) => `<h2>${name}</h2>${body}`).join('\n')}</div>
  </div>
</section>`
export const p = (...list) => list.map((t) => `<p>${t}</p>`).join('')
export const ul = (...list) => `<ul>${list.map((t) => `<li>${t}</li>`).join('')}</ul>`
