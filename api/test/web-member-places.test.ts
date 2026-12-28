// The places of a member's page: every old address leads to one of them, every kind of record about a member goes back to one, and each has its help.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MEMBER_PLACES, memberAddress, placeOf } from '../../web/src/lib/member-places.js';
import { TERMS, helpPlaces, placeHelp } from '../../web/src/modules/help/place-help.js';
import { ARTICLES } from '../../web/src/modules/help/articles.js';

const web = path.resolve(import.meta.dirname, '../../web/src'); const read = (f: string) => readFileSync(path.join(web, f), 'utf8'); const page = read('modules/members/index.tsx');
const files = (dir: string): string[] => readdirSync(path.join(web, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []));
const moved = Object.fromEntries([.../registerMovedTabs\('member', \{([\s\S]*?)\n\}\)/.exec(page)![1]!.matchAll(/(?:'([^']+)'|(\w+)): '([^']+)'/g)].map((m) => [m[1] ?? m[2]!, m[3]!]));
const layout = [.../registerRecordLayout\('member', \[([\s\S]*?)\n\]\)/.exec(page)![1]!.matchAll(/place\('([^']+)', '[^']+', \[([^\]]+)\]/g)].map((m) => ({ key: m[1]!, parts: [...m[2]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!) }));
const known = new Set(layout.flatMap((p) => [p.key, ...p.parts]));

describe('places of a member', () => {
  it('stand in the page as they are named', () => { expect(layout.map((p) => p.key)).toEqual(Object.keys(MEMBER_PLACES)); });
  it('every part stands in one place only', () => { const all = layout.flatMap((p) => p.parts); expect(all.filter((p, i) => all.indexOf(p) !== i)).toEqual([]); });
  it('every old name of a tab leads to a place or a part of one', () => { expect(Object.keys(moved).length).toBeGreaterThan(15); expect(Object.entries(moved).filter(([, to]) => !known.has(to))).toEqual([]); });
  it('every link to a member in the app names a place that exists', () => {
    const lost: string[] = []; for (const f of files('modules').concat(files('pages'), files('platform'), files('lib'))) for (const [, tab] of read(f).matchAll(/\/o\/member\/\$\{[^}]+\}\?tab=([\w-]+)/g)) if (!known.has(tab!) && !moved[tab!]) lost.push(`${f}: ${tab}`);
    expect(lost).toEqual([]);
  });
  it('a record of a kind that nobody placed goes back to the overview', () => { expect(placeOf('form_response')).toBe('assessments'); expect(placeOf('something_new')).toBe('overview'); expect(memberAddress('x', placeOf('something_new'))).toBe('/o/member/x'); });
  it('each has a short help that leads to a topic', () => {
    const ids = new Set(ARTICLES.map((a) => a.id)); for (const p of layout) { const help = placeHelp('member', p.key); expect(help, p.key).toBeTruthy(); expect(ids.has(help!.article), `${p.key}: ${help!.article}`).toBe(true); for (const t of help!.terms ?? []) expect(TERMS[t]).toBeTruthy(); }
  });
  it('the short help names only labels that stand on a screen', () => {
    const screens = files('modules').concat(files('platform'), files('ui')).filter((f) => !f.startsWith('modules/help/')).map(read).join('\n'); const missing: string[] = [];
    for (const [key, h] of Object.entries(helpPlaces('member'))) for (const s of h.steps ?? []) for (const [, label] of s.matchAll(/\*\*(.+?)\*\*/g)) if (!screens.includes(label!)) missing.push(`${key}: ${label}`); expect(missing).toEqual([]);
  });
});
describe('a task from the page of a member', () => {
  it('opens among the member’s tasks, and any other link stays', async () => {
    const { taskHere } = await import('../../web/src/lib/member-places.js'); expect(taskHere('m1', '/tasks?task=t-1')).toBe('/o/member/m1?tab=tasks&task=t-1'); expect(taskHere('m1', '/referrals')).toBe('/referrals'); expect(taskHere('m1', '/tasks?view=late')).toBe('/tasks?view=late');
  });
});
