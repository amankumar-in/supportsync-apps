// Serves the built website and emails its two forms. Node only, no packages.
// The addresses and the key are settings of the server (site/README.md). None of them reaches a page.
import { createServer } from 'node:http'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, extname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync, gzipSync } from 'node:zlib'
import { createForms } from './forms.mjs'

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2' }
const SAFE = {
  'x-content-type-options': 'nosniff', 'x-frame-options': 'SAMEORIGIN', 'referrer-policy': 'strict-origin-when-cross-origin',
  'content-security-policy': "frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'; script-src 'self'",
}
/** Menus, not pages: whoever shortens an address of a page below them comes to the homepage. */
const MENUS = ['/product', '/programs']

/** Every file of the website, read once. Only these are ever served, so no address can reach another file. */
const readSite = (folder) => new Map(readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => {
  const file = join(entry.parentPath, entry.name); const body = readFileSync(file); const type = TYPES[extname(file)] ?? 'application/octet-stream'
  const text = /^text|xml/.test(type)
  return [`/${relative(folder, file).replaceAll('\\', '/')}`.replace(/\/index\.html$/, '/'), {
    type, body, br: text ? brotliCompressSync(body) : null, gzip: text ? gzipSync(body) : null,
    cache: type.startsWith('text/html') ? 'no-cache' : /^(image|font)\//.test(type) ? 'public, max-age=2592000' : 'public, max-age=300, must-revalidate',
  }]
}))

export function createSite({ folder, env = process.env, fetch: post = fetch, log = console, wait }) {
  const files = readSite(folder); const { forms, demo } = createForms({ env, fetch: post, log, wait })
  const home = env.SITE_URL ? new URL(env.SITE_URL) : null
  const answer = (response, status, headers = {}, body = '') => { response.writeHead(status, { ...SAFE, 'cache-control': 'no-store', ...headers }); response.end(body) }
  const page = (request, response, status, file) => {
    const wanted = String(request.headers['accept-encoding'] ?? '')
    const packed = file.br && /\bbr\b/.test(wanted) ? 'br' : file.gzip && /\bgzip\b/.test(wanted) ? 'gzip' : null
    const body = packed ? file[packed] : file.body
    answer(response, status, { 'content-type': file.type, 'cache-control': file.cache, 'content-length': body.length, ...(file.br ? { vary: 'accept-encoding' } : {}), ...(packed ? { 'content-encoding': packed } : {}) }, request.method === 'HEAD' ? '' : body)
  }
  const app = env.LOGIN_URL ? new URL(env.LOGIN_URL).origin : ''
  const learning = { api: String(env.LEARNING_API || env.APP_API || '').replace(/\/$/, ''), app: app || '/', signIn: app ? `${app}/sign-in?next=learning` : '/' }
  return createServer((request, response) => {
    let path
    try { path = decodeURIComponent(String(request.url).split('?')[0]) } catch { path = '/404.html' }
    if (path === '/health') return answer(response, 200, { 'content-type': 'text/plain' }, 'ok')
    if (home && String(request.headers.host ?? '').toLowerCase().replace(/:\d+$/, '') === `www.${home.hostname}`) return answer(response, 301, { location: `${home.origin}${request.url.startsWith('/') && !request.url.startsWith('//') ? request.url : '/'}` })
    if (path === '/demo/open' || (request.method === 'POST' && ['/demo/times', '/demo/code'].includes(path))) return void demo(request, (status, body) => answer(response, status, { 'content-type': 'application/json; charset=utf-8' }, JSON.stringify(body)))
    if (path === '/send') {
      if (request.method === 'POST') return void forms(request, (status, body, location) => location ? answer(response, 303, { location }) : answer(response, status, { 'content-type': 'application/json; charset=utf-8' }, JSON.stringify(body)))
      return page(request, response, 404, files.get('/404.html'))
    }
    if (!['GET', 'HEAD'].includes(request.method)) return answer(response, 405, { allow: 'GET, HEAD' })
    // The learning site (src/learning) is one page that draws each address under /learning/ itself. Its settings come from the server.
    if (path === '/learning/config.json') return answer(response, 200, { 'content-type': 'application/json; charset=utf-8' }, JSON.stringify(learning))
    const file = path === '/404.html' ? null : files.get(path) ?? (path.startsWith('/learning/') && !extname(path) ? files.get('/learning/') : undefined)
    if (file) return page(request, response, 200, file)
    if (MENUS.includes(path.replace(/\/$/, ''))) return answer(response, 302, { location: '/' })
    if (files.has(`${path}/`)) return answer(response, 301, { location: `${path}/` })
    return page(request, response, 404, files.get('/404.html'))
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const site = createSite({ folder: join(dirname(fileURLToPath(import.meta.url)), '..', 'dist') })
  site.requestTimeout = 30_000
  site.listen(Number(process.env.PORT) || 8080, () => console.log('The website is running'))
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => site.close(() => process.exit(0)))
}
