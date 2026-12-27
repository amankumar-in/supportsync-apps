// Which pages of the app a change can reach, worked out from what each file of web/src brings in. The camera leaves out only pages that no changed file is a part of, and names those that are reached and that it does not open.
// When in doubt a page is reached: a file outside web/src, one that the start of the app or its frame brings in, or one that nobody is known to use reaches every page.
import fs from 'node:fs'; import path from 'node:path';

/** The files that hold a table of pages, and where their pages stand. Every module's own list stands at the root. */
const TABLES = [['App.tsx', '/'], ['shell/AppShell.tsx', '/'], ['portal/PortalApp.tsx', '/my'], ['console/ConsoleApp.tsx', '/console'], ['public/PublicSite.tsx', '/demo'], ['modules/setup/SetupPage.tsx', '/setup'], ['modules/setup/RolesSetup.tsx', '/setup/roles'], ['modules/workflow/automation/AutomationSetup.tsx', '/setup/automation'], ['modules/workflow/builder/WorkflowsSetup.tsx', '/setup/workflows']];
const read = (f) => fs.readFileSync(f, 'utf8'); const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? files(path.join(d, x.name)) : [path.join(d, x.name)]));

export function map(web) {
  const src = path.join(web, 'src'); const all = new Set(files(src)); const texts = new Map(); const text = (f) => { if (!texts.has(f)) texts.set(f, /\.(tsx?|css|m?js)$/.test(f) ? read(f) : ''); return texts.get(f); };
  const find = (from, to) => { const at = path.resolve(path.dirname(from), to.split('?')[0]); return [at, `${at}.ts`, `${at}.tsx`, `${at}.css`, path.join(at, 'index.ts'), path.join(at, 'index.tsx'), at.replace(/\.js$/, '.ts')].find((x) => all.has(x)); };
  const brings = (f, t = text(f)) => [...t.matchAll(/(?:from|import|url\()\s*\(?\s*['"]?(\.{1,2}\/[^'")\s]+)/g)].map((m) => find(f, m[1])).filter(Boolean);
  // The routes, each with the files that its own line loads. Those are the page; what else a table brings in is the frame of all its pages.
  const routes = []; const own = new Map();
  for (const f of all) {
    if (!/\.tsx?$/.test(f)) continue; const t = text(f); const table = TABLES.find(([x]) => path.join(src, x) === f); if (!table && !/registerModule|SetupRoutes/.test(t + f)) continue;
    const names = new Map([...t.matchAll(/const (\w+)\s*=\s*(?:lazy|page|later)\([^;]*?import\('([^']+)'\)/g)].map((m) => [m[1], find(f, m[2])]));
    const add = (at, line) => { const loads = [...line.matchAll(/import\('([^']+)'\)/g)].map((m) => find(f, m[1])).filter(Boolean); for (const [, n] of line.matchAll(/(?:<|element: )([A-Z]\w+)/g)) if (names.get(n)) loads.push(names.get(n));
      if (/<Navigate|<To[A-Z]\w*[ /]/.test(line) && !loads.length) return; for (const l of loads) (own.get(f) ?? own.set(f, new Map()).get(f)).set(l, (own.get(f).get(l) ?? 0) + 1);
      routes.push({ path: `/${[table?.[1] ?? '', at].join('/')}`.replace(/\/+/g, '/').replace(/(.)\/(\*)?$/, '$1'), table: f, loads, component: /(?:<|element: )([A-Z]\w+)/.exec(line.replace(/<(Guard|Route|Suspense|ScreenLock|ProveGate)\b/g, ''))?.[1] }); };
    for (const m of t.matchAll(/<Route (?:index|path="([^"]*)")([^\n]*)/g)) add(m[1] ?? '', m[2]);
    if (!table) for (const line of t.split(/(?=\{ path: ')/)) { const m = /^\{ path: '([^']+)',(?=[^{}]*element:)/.exec(line); if (m) add(m[1], line); }
  }
  // What a table also uses outside of its routes, as a tab for example, is brought in like everything else.
  for (const [f, loads] of own) { const rest = text(f).split('\n').filter((l) => !/<Route |path: '|^const \w+\s*=\s*(lazy|page)\(/.test(l)).join('\n'); const names = [...text(f).matchAll(/^const (\w+)\s*=\s*(?:lazy|page)\([^;]*?import\('([^']+)'\)/gm)]; for (const l of [...loads.keys()]) if (brings(f, rest).includes(l) || names.some(([, n, to]) => find(f, to) === l && new RegExp(`\\b${n}\\b`).test(rest))) loads.delete(l); }
  /** Everything a file brings in, step by step. A table of pages does not bring in the pages it only loads when they are opened. */
  const known = new Map(); const closure = (start) => { const key = start.join(); if (known.has(key)) return known.get(key); const got = new Set(); const todo = [...start]; while (todo.length) { const f = todo.pop(); if (got.has(f)) continue; got.add(f); for (const x of brings(f)) if (!own.get(f)?.has(x)) todo.push(x); } known.set(key, got); return got; };
  const start = closure([path.join(src, 'main.tsx')]); const frames = (r) => { const t = path.relative(src, r.table); return t.startsWith('portal/PortalApp') ? ['portal/PortalApp.tsx'] : t.startsWith('console/') ? ['console/ConsoleApp.tsx'] : t.startsWith('public/') ? ['public/PublicSite.tsx'] : t === 'App.tsx' ? [] : ['shell/AppShell.tsx', t]; };
  for (const r of routes) r.parts = [start, ...frames(r).map((x) => closure([path.join(src, x)])), closure(r.loads)];
  return { src, all, routes };
}
const like = (route, at) => { const b = at.split('?')[0].split('/'); const a = route.split('/').slice(0, route.endsWith('?') ? b.length : undefined); return a.length === b.length && a.every((x, i) => x.startsWith(':') || x === b[i]); };

/** `changed`: paths below web/, as git names them. Tells of an address whether the change can be seen there, and which pages it reaches. */
export function reach(folders, changed) {
  const maps = folders.map(map); const quiet = (f) => /\.(md|test\.tsx?)$/.test(f); const loud = changed.filter((f) => !quiet(f));
  const holds = (m, r, f) => r.parts.some((p) => p.has(path.join(m.src, '..', f)));
  // Not below web/src, or used by no page that is known: every page counts as reached.
  const everywhere = loud.some((f) => !f.startsWith('src/') || !maps.some((m) => m.routes.some((r) => holds(m, r, f))));
  const hit = (m, r) => everywhere || loud.some((f) => holds(m, r, f));
  const pages = new Map(); for (const m of maps) for (const r of m.routes) pages.set(r.path, pages.get(r.path) || hit(m, r));
  return { everywhere, sees: (at) => { const known = [...pages].filter(([p]) => like(p, at)); const exact = known.filter(([p]) => !p.includes(':')); return !known.length || (exact.length ? exact : known).some(([, y]) => y); }, reached: [...pages].filter(([, y]) => y).map(([p]) => p), like };
}
