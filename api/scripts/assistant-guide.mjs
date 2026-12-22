// Copies the web app's menu and help manual to where the assistant reads them (src/modules/assistant/guide.json).
import { readFileSync, writeFileSync } from 'node:fs';
const { ARTICLES } = await import('../../web/src/modules/help/articles.ts');
const nav = readFileSync(new URL('../../web/src/shell/nav.tsx', import.meta.url), 'utf8'); const seen = new Set(); const pages = [];
for (const [, label, path] of nav.matchAll(/label: '((?:[^'\\\\]|\\\\.)*)', path: '([^']+)'/g)) if (!seen.has(path) && !path.startsWith('/console')) { seen.add(path); pages.push({ label: label.replace(/\\\\'/g, "'"), path }); }
const text = `${JSON.stringify({ pages, help: ARTICLES.map(({ title, words, parts }) => ({ title, words, parts })) }, null, 0)}\n`; const target = new URL('../src/modules/assistant/guide.json', import.meta.url);
if (process.argv.includes('--check')) console.log(readFileSync(target, 'utf8') === text ? 'guide: same' : 'guide: different'); else { writeFileSync(target, text); console.log(`${pages.length} pages, ${ARTICLES.length} help topics`); }
