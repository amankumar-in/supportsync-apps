// The menu always says where a person is: every address of the staff app and every kind of record stands in an area, and what a role has no area for keeps the area it was opened from.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import '../src/objects/index.js';
import { allObjects } from '../src/platform/registry.js';

const src = path.resolve(import.meta.dirname, '../../web/src');
const files = (dir: string): string[] => readdirSync(path.join(src, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
const inner = /^(portal|console|public)\//;
const slash = (p: string) => `/${p.replace(/^\//, '')}`;
const routes = files('').filter((f) => !inner.test(f)).flatMap((f) => [...readFileSync(path.join(src, f), 'utf8').matchAll(/\bpath:\s*'([^']*)',\s*element\b(?=(.{0,40}))/g)].map((m) => ({ path: slash(m[1]!), forwards: /<(Navigate|To)/.test(m[2]!) })));
const shell = [...readFileSync(path.join(src, 'shell/AppShell.tsx'), 'utf8').matchAll(/<Route path="([^"*]+)"/g)].map((m) => ({ path: slash(m[1]!), forwards: false }));
vi.mock('../../web/src/modules/registry', () => ({ moduleRoutes: () => routes, moduleNav: () => [] }));
vi.mock('../../web/src/ui/Icon', () => ({ Icon: () => null }));
const nav = await import('../../web/src/shell/nav.js');

/** Old addresses that only forward, by a page of their own. */
const OLD = ['/setup', '/work'];
/** Pages of SupportSync's own sales in the console, which no agency has. */
const OURS = ['/renewals'];
type Kinds = Parameters<typeof nav.buildAreas>[0];
const kinds = allObjects() as unknown as Kinds; const all = () => true;
const areas = nav.buildAreas(kinds, all); const admin = nav.buildAdmin(kinds, all);
const stands = (pathname: string, places: string[] = [], came: { path: string; area?: string } | null = null, mine = areas) => { const at = nav.standing({ pathname, places, came }, kinds, mine, mine === areas ? admin : [], mine === areas); return at.kind === 'settings' ? 'settings' : at.area?.key ?? (at.group ? `admin-${at.group.key}` : null); };

describe('the area marked in the menu', () => {
  it('is there for every address of the staff app', () => {
    const paths = [...routes, ...shell].filter((r) => !r.forwards).map((r) => r.path.replace(/\/\*$/, '').replace(/:[A-Za-z_]+/g, 'x'));
    expect(paths.length).toBeGreaterThan(200);
    expect(paths.filter((p) => !p.startsWith('/o/x') && !nav.NOWHERE.includes(p) && !['/admin', ...OLD, ...OURS].includes(p) && !stands(p))).toEqual([]);
    expect(OURS.filter((p) => stands(p))).toEqual([]);
  });
  it('is there for the list and the record of every kind', () => {
    expect(kinds.length).toBeGreaterThan(200);
    expect(kinds.filter((k) => !stands(`/o/${k.key}`) || !stands(`/o/${k.key}/x`)).map((k) => k.key)).toEqual([]);
  });
  it('names in its table only kinds that exist', () => {
    expect([...areas, ...admin].flatMap((a) => a.prefixes).filter((p) => p.startsWith('/o/') && !kinds.some((k) => p === `/o/${k.key}`))).toEqual([]);
  });
  it('is Members for what is about a member, and stays where it was opened from', () => {
    const member = ['/o/member/m1', '/o/member'];
    expect(stands('/o/coverage/c1')).toBe('members');
    expect(stands('/billing/claims/c1', member)).toBe('members');
    expect(stands('/billing/claims/c1', member, { path: '/', area: 'home' })).toBe('members');
    expect(stands('/billing/claims/c1', member, { path: '/billing', area: 'billing' })).toBe('billing');
    expect(stands('/care-plans/start', ['/care-plans/p1', ...member], { path: '/forms/responses/r1', area: 'members' })).toBe('members');
    expect(stands('/care-plans/start', ['/care-plans/p1', ...member])).toBe('members');
    expect(stands('/o/member/m1', ['/o/member'], { path: '/billing/claims', area: 'billing' })).toBe('members');
  });
  it('is the one the person came from when the role has no area of its own for a page', () => {
    const mine = areas.filter((a) => a.key !== 'billing');
    expect(stands('/funding', [], { path: '/reports', area: 'reports' }, mine)).toBe('reports');
    expect(stands('/setup/forms', [], { path: '/notes', area: 'clinical' }, mine)).toBe('clinical');
    expect(stands('/search', [], { path: '/reports', area: 'reports' }, mine)).toBeNull();
    expect(stands('/', [], { path: '/reports', area: 'reports' }, mine)).toBe('home');
  });
});
