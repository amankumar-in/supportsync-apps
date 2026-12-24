// Copies the web app's menu and help manual to where the assistant reads them (src/modules/assistant/guide.json).
import { readFileSync, writeFileSync } from 'node:fs';
const { ARTICLES } = await import('../../web/src/modules/help/articles.ts');
const nav = readFileSync(new URL('../../web/src/shell/nav.tsx', import.meta.url), 'utf8'); const seen = new Set(); const pages = [];
for (const [, label, path] of nav.matchAll(/label: '((?:[^'\\\\]|\\\\.)*)', path: '([^']+)'/g)) if (!seen.has(path) && !path.startsWith('/console')) { seen.add(path); pages.push({ label: label.replace(/\\\\'/g, "'"), path }); }
const text = `${JSON.stringify({ pages, help: ARTICLES.map(({ title, words, parts }) => ({ title, words, parts })) }, null, 0)}\n`; const target = new URL('../src/modules/assistant/guide.json', import.meta.url);
if (process.argv.includes('--check')) console.log(readFileSync(target, 'utf8') === text ? 'guide: same' : 'guide: different'); else { writeFileSync(target, text); console.log(`${pages.length} pages, ${ARTICLES.length} help topics`); }

// The words on every page of Admin, so that its search finds a single setting (web/src/modules/setup/home/settings-index.json). They are read from the screens: labels of fields, titles
// of sections and tabs, in the page's own file and in the files beside it that the page uses.
const { existsSync, readdirSync, statSync } = await import('node:fs'); const { dirname, join, resolve } = await import('node:path'); const { fileURLToPath } = await import('node:url');
const web = fileURLToPath(new URL('../../web/src/', import.meta.url)); const read = (file) => readFileSync(file, 'utf8');
const files = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : /\.tsx$/.test(n) ? [p] : []; });
const at = (from, spec) => ['.tsx', '.ts', '/index.tsx'].map((e) => resolve(dirname(from), spec) + e).find((p) => existsSync(p));
/** Which file draws an address: the modules name it in their routes, and a page with parts names its own routes. */
const pageOf = new Map();
for (const f of [...files(join(web, 'modules')), ...files(join(web, 'portal/staff'))]) {
  const src = read(f); for (const [, path, spec] of src.matchAll(/path: '([^']+)', element: (?:lazy|page)\(\(\) => import\('([^']+)'\)/g)) { const to = at(f, spec); if (to) pageOf.set(`/${path.replace(/^\/|\/?\*$/g, '')}`, to); }
}
const inner = (file, base, path) => { const src = read(file); const rest = path.slice(base.length + 1); const [, name] = new RegExp(`<Route path="${rest}(?:/\\*)?"[^\\n]*?<(?!Guard|Navigate)([A-Z]\\w+) ?/>`).exec(src) ?? []; if (!name) return null; const [, spec] = new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from '([^']+)'`).exec(src) ?? []; return spec ? at(file, spec) : null; };
const PLAIN = /^[A-Z][^{}<>$]{2,60}$/; const DULL = new Set(['Search', 'Status', 'Name', 'Kind', 'Reason', 'Note', 'Access denied', 'Actions', 'Close', 'All', 'Description', 'Label', 'Type', 'Date', 'When', 'By', 'Item', 'Items', 'Version', 'Source', 'Subject', 'Off', 'On', 'Open', 'Yes', 'Could not save.', 'Remove', 'Delete', 'History']);
const wordsOf = (file, depth = 2, seen = new Set()) => {
  if (seen.has(file)) return []; seen.add(file); const src = read(file); const own = [...src.matchAll(/(?:\blabel|\btitle|\blegend|\bhead)=(?:"([^"]+)"|\{?'([^'\n]+)')|\b(?:label|title): '((?:[^'\\]|\\.)+)'/g)].map((m) => m[1] ?? m[2] ?? m[3]).concat([...src.matchAll(/<Checkbox[^>]*>([^<{]+)<\/Checkbox>/g)].map((m) => m[1]));
  const near = depth ? [...src.matchAll(/from '(\.\/[^']+)'/g)].map((m) => at(file, m[1])).filter((p) => p && p.endsWith('.tsx')) : []; return [...own, ...near.flatMap((p) => wordsOf(p, depth - 1, seen))];
};
const admin = nav.slice(nav.indexOf('const ADMIN'), nav.indexOf('/** Settings: each person')); const index = {};
for (const [, path] of admin.matchAll(/path: '([^']+)'/g)) {
  const [plain] = path.split('?'); if (index[path] || path.includes('?')) continue; let file = pageOf.get(plain); if (!file) { const base = [...pageOf.keys()].filter((k) => plain.startsWith(`${k}/`)).sort((a, b) => b.length - a.length)[0]; if (base) file = inner(pageOf.get(base), base, plain); }
  // These pages take their lists from the server.
  const server = { '/setup/defaults': ['modules/setup/defaults.ts', /label: '([^']+)', help/g], '/setup/features': ['platform/features.ts', /name: '([^']+)', about/g], '/setup/protected-rules': ['platform/guardrails.ts', /name: '([^']+)', about/g] }[path];
  const more = server ? [...read(fileURLToPath(new URL(`../src/${server[0]}`, import.meta.url))).matchAll(server[1])].map((m) => m[1]) : [];
  if (file) index[path] = [...new Set([...wordsOf(file), ...more].filter((w) => w && PLAIN.test(w) && !DULL.has(w)))].slice(0, 160);
}
const words = `${JSON.stringify(index, null, 0)}\n`; const target2 = join(web, 'modules/setup/home/settings-index.json');
if (process.argv.includes('--check')) console.log(existsSync(target2) && readFileSync(target2, 'utf8') === words ? 'settings: same' : 'settings: different'); else { writeFileSync(target2, words); console.log(`${Object.keys(index).length} pages of settings, ${Object.values(index).flat().length} words; without words: ${[...admin.matchAll(/path: '([^'?]+)'/g)].map((m) => m[1]).filter((p) => !index[p]?.length).join(', ') || 'none'}`); }
