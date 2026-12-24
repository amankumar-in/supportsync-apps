// Builds the public website into site/dist. The repository is public and holds no site addresses:
//   BOOK_URL, LOGIN_URL, CONTACT_URL, PRIVACY_URL and TERMS_URL come from the environment.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const src = join(root, 'src')
const dist = join(root, 'dist')

const LINKS = ['BOOK_URL', 'LOGIN_URL', 'CONTACT_URL', 'PRIVACY_URL', 'TERMS_URL']
const missing = LINKS.filter((name) => !process.env[name])
if (missing.length) console.warn(`Not set, linked to "#": ${missing.join(', ')}`)

const escape = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
const icon = (name) =>
  readFileSync(join(src, 'icons', `${name}.svg`), 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\s(class|width|height|xmlns)="[^"]*"/g, (found, key, at, all) => (at < all.indexOf('>', all.indexOf('<svg')) ? '' : found))
    .replace('<svg', '<svg class="i" aria-hidden="true"')
    .replace(/\s*\n\s*/g, ' ')
    .trim()

const page = readFileSync(join(src, 'index.html'), 'utf8')
  .replace(/\{\{i:([a-z0-9-]+)\}\}/g, (_, name) => icon(name))
  .replace(/\{\{svg:([a-z0-9-]+)\}\}/g, (_, name) => readFileSync(join(src, 'img', `${name}.svg`), 'utf8').trim())
  .replace(/\{\{([A-Z_]+)\}\}/g, (_, name) => {
    if (!LINKS.includes(name)) throw new Error(`Unknown setting ${name}`)
    return escape(process.env[name] || '#')
  })

const body = page.replace(/<p[^>]*>[^<]*Medi-Cal[^<]*</g, (text) => text.replace(/Medi-Cal/g, '<span class="nb">Medi-Cal</span>'))

mkdirSync(dist, { recursive: true })
writeFileSync(join(dist, 'index.html'), body)
cpSync(join(src, 'styles.css'), join(dist, 'styles.css'))
cpSync(join(src, 'fonts'), join(dist, 'fonts'), { recursive: true })
cpSync(join(src, 'img'), join(dist, 'img'), { recursive: true })
console.log('Built site/dist')
