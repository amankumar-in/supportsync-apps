// Starts the learning site: finds the server, loads what the person may see and shows the page of the address.
import { state, h, reload, onRender, go, leave } from './core.js'
import { page } from './pages.js'
import { managePage } from './edit.js'

const root = document.getElementById('root')
const WANTED = 'learning.wanted'

function chrome(content) {
  const here = location.pathname
  const link = (href, name) => h('a', { href, 'aria-current': (href === '/learning/' ? here === href : here.startsWith(href)) ? 'page' : null }, name)
  return [h('header.top', h('div.wrap.top-row', h('a.logo', { href: '/' }, 'SupportSync'), h('b.product', 'Learning'),
    h('nav', { 'aria-label': 'Learning' }, link('/learning/', 'Home'), link('/learning/catalog', 'Catalog'), link('/learning/progress', 'My progress'), state.lib.me.editor ? link('/learning/manage', 'Manage content') : null),
    h('span.me', state.lib.me.name), h('a', { href: state.config.app }, 'Open the app'))), content]
}
function render() {
  leave()
  const path = location.pathname
  const content = path === '/learning/manage' && state.lib.me.editor ? managePage() : page(path)
  root.replaceChildren(...chrome(content))
  document.title = `${root.querySelector('h1')?.textContent ?? 'Learning'} | SupportSync`
}

function stopped(error) {
  if (error.status === 401 || error.status === 423) {
    localStorage.setItem(WANTED, location.pathname + location.search)
    const locked = error.status === 423
    return root.replaceChildren(h('main#main.gate', h('h1', locked ? 'Your screen is locked' : 'Sign in to learn'), h('p', locked ? 'Unlock it in the app, then come back to this page.' : 'Learning is for people who use Support Sync. Sign in with your usual account.'),
      h('a.btn', { href: locked ? state.config.app : state.config.signIn }, locked ? 'Open the app' : 'Sign in')))
  }
  root.replaceChildren(h('main#main.gate', h('h1', 'Learning did not open'), h('p', error.status ? error.message : 'The server did not answer. Check your connection and try again.'), h('button.btn', { type: 'button', onclick: () => location.reload() }, 'Try again')))
}

// Links inside the site change the page without loading it again.
document.addEventListener('click', (event) => {
  const a = event.target.closest('a')
  if (!a || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || a.target || a.origin !== location.origin || !a.pathname.startsWith('/learning/')) return
  event.preventDefault(); go(a.pathname + a.search)
})
window.addEventListener('popstate', render)

try {
  state.config = await (await fetch('/learning/config.json')).json()
  await reload()
  onRender(render)
  const wanted = localStorage.getItem(WANTED); localStorage.removeItem(WANTED)
  if (wanted?.startsWith('/learning/') && location.pathname === '/learning/') history.replaceState({}, '', wanted)
  render()
} catch (error) { stopped(error) }
