// Builds the public website into site/dist: plain HTML, one folder for each page, no dependencies.
//   node site/build.mjs             missing settings are listed
//   node site/build.mjs --release   refuses to build while a setting is missing
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { missing, settings } from './settings.mjs'
import { layout } from './src/layout.mjs'
import company from './src/pages/company.mjs'
import product from './src/pages/product.mjs'
import programs from './src/pages/programs.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const src = join(root, 'src')
const dist = join(root, 'dist')

if (missing.length) {
  if (process.argv.includes('--release')) { console.error(`These settings are missing (site/settings.mjs): ${missing.join(', ')}`); process.exit(1) }
  console.warn(`Missing settings, left out of the pages: ${missing.join(', ')}`)
}

const read = (...path) => readFileSync(join(src, ...path), 'utf8')
const icon = (name) => {
  const svg = read('icons', `${name}.svg`).replace(/<!--[\s\S]*?-->/g, '').replace(/\s*\n\s*/g, ' ').trim()
  const [, open, rest] = svg.match(/^(<svg[^>]*>)([\s\S]*)$/)
  return open.replace(/\s(class|width|height|xmlns)="[^"]*"/g, '').replace('<svg', '<svg class="i" aria-hidden="true"') + rest
}
const fill = (html) => html
  .replace(/\{\{> ([a-z]+)\}\}/g, (_, name) => read('pieces', `${name}.html`).trim())
  .replace(/\{\{i:([a-z0-9-]+)\}\}/g, (_, name) => icon(name))
  .replace(/\{\{svg:([a-z0-9-]+)\}\}/g, (_, name) => read('img', `${name}.svg`).trim())
/** These never break at their hyphen. */
const KEEP = /Medi-Cal|justice-involved|move-in/gi
const whole = (html) => html.replace(/<(p|h1|h2|h3|li)([^>]*)>[^<]+</g, (text) => text.replace(/>[^<]+</, (words) => words.replace(KEEP, '<span class="nb">$&</span>')))

const home = {
  path: '/', title: 'SupportSync | EHR and CRM software for Medi-Cal community care',
  description: 'SupportSync brings referrals, care management, scheduling, and billing together for California agencies that serve Medi-Cal members.',
  body: read('pages', 'home.html'),
}
const pages = [home, ...product, ...programs, ...company]

rmSync(dist, { recursive: true, force: true })
for (const page of pages) {
  const file = join(dist, page.path.endsWith('/') ? `${page.path}index.html` : page.path)
  mkdirSync(dirname(file), { recursive: true })
  const html = whole(fill(layout(page)))
  if (html.includes('{{')) throw new Error(`${page.path}: ${html.slice(html.indexOf('{{'), html.indexOf('{{') + 40)} was not filled in`)
  writeFileSync(file, html)
}

// Every link, picture and address inside the site must exist.
// The learning site is its own small app under /learning/ (src/learning), not one of these pages.
const known = new Set([...pages.map((page) => page.path), '/learning/'])
for (const page of pages) {
  for (const [, at] of fill(layout(page)).matchAll(/(?:href|src)="(\/[^"]*)"/g)) {
    if (!known.has(at) && !['/styles.css', '/site.js', '/demo.js'].includes(at) && !/^\/(img|fonts)\//.test(at)) throw new Error(`${page.path} links to ${at}, which does not exist`)
  }
}

for (const name of ['styles.css', 'site.js', 'demo.js', 'fonts', 'img', 'learning']) cpSync(join(src, name), join(dist, name), { recursive: true, filter: (from) => !from.endsWith('.md') })
writeFileSync(join(dist, 'robots.txt'), `User-agent: *\nAllow: /\n${settings.SITE_URL ? `Sitemap: ${settings.SITE_URL}/sitemap.xml\n` : ''}`)
if (settings.SITE_URL) writeFileSync(join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.filter((page) => page.index !== false).map((page) => `<url><loc>${settings.SITE_URL}${page.path}</loc></url>`).join('\n')}\n</urlset>\n`)
console.log(`Built ${pages.length} pages into site/dist`)
