// The way back goes one level up and never swaps two pages for each other, however somebody came to a page: by a link in an email, through the list, from a queue, after a reload.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memberWay, memberAddress, placeOf } from '../../web/src/lib/member-places.js';

const kept = new Map<string, string>(); let entries: string[] = []; let at = 0;
vi.stubGlobal('sessionStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
vi.stubGlobal('window', { history: { get state() { return { idx: at }; } } });
const trail = await import('../../web/src/lib/trail.js');

const arrive = () => { const [path, search] = entries[at]!.split('?'); trail.visit(path!, search ? `?${search}` : ''); };
/** A press on a link. */
const go = (url: string) => { entries = [...entries.slice(0, at + 1), url]; at = entries.length - 1; arrive(); };
/** The page is opened in a new tab. */
const direct = (url: string) => { kept.clear(); trail.forget(); entries = [url]; at = 0; arrive(); };
const reload = () => { trail.forget(); arrive(); };
interface Way { to: string; label: string; above?: Array<{ to: string; label: string }> }
/** The header's back button: to the page in the history when it stands there, else in place of this one. */
const back = (parent: Way) => { const up = trail.levelUp(entries[at]!.split('?')[0]!, parent); if (up.back) at -= up.back; else { entries = [...entries.slice(0, at), up.to, ...entries.slice(at + 1)]; } arrive(); return entries[at]!; };

const ID = '11111111-1111-4111-8111-111111111111'; const NAME = 'Sam Example'; const FORM = '/forms/responses/f1'; const list = { to: '/o/member', label: 'Members' };
/** What every page of a member names as the page over it. */
const parentOf = (url: string): Way | null => {
  const [path, asked] = url.split('?'); if (path === '/o/member') return null; const tab = new URLSearchParams(asked).get('tab');
  if (path === `/o/member/${ID}`) return tab ? { to: memberAddress(ID), label: NAME, above: [list] } : list;
  return memberWay(ID, NAME, placeOf('form_response'));
};
const upToTheTop = () => { const seen = [entries[at]!]; for (let i = 0; i < 10; i++) { const p = parentOf(entries[at]!); if (!p) return seen; seen.push(back(p)); } return seen; };

describe('the way back', () => {
  beforeEach(() => { kept.clear(); trail.forget(); entries = []; at = 0; });
  const LEVELS = [FORM, `/o/member/${ID}?tab=assessments`, `/o/member/${ID}`, '/o/member'];
  it('climbs to the list from a form that was opened by its address', () => { direct(FORM); expect(upToTheTop()).toEqual(LEVELS); });
  it('climbs the same way after a reload on every page', () => { direct(FORM); const seen = [FORM]; for (let i = 0; i < 3; i++) { reload(); seen.push(back(parentOf(entries[at]!)!)); } expect(seen).toEqual(LEVELS); });
  it('takes the pages that somebody came through, with the search of the list', () => {
    direct('/'); go('/o/member?q=sam&view=mine'); go(`/o/member/${ID}`); go(`/o/member/${ID}?tab=assessments`); go(FORM); const n = entries.length;
    expect(upToTheTop()).toEqual([FORM, `/o/member/${ID}?tab=assessments`, `/o/member/${ID}`, '/o/member?q=sam&view=mine']); expect(entries).toHaveLength(n); expect(at).toBe(1);
  });
  it('does not lead down again: two pages never lead to each other', () => {
    direct(`/o/member/${ID}?tab=assessments`); go(FORM); back(parentOf(FORM)!); go(FORM); back(parentOf(FORM)!); expect(entries[at]).toBe(`/o/member/${ID}?tab=assessments`);
    expect(back(parentOf(entries[at]!)!)).toBe(`/o/member/${ID}`); expect(back(parentOf(entries[at]!)!)).toBe('/o/member');
  });
  it('passes over other places that were looked at in between', () => {
    direct('/o/member'); go(`/o/member/${ID}`); for (const t of ['visits', 'notes', 'assessments']) go(`/o/member/${ID}?tab=${t}`); go(FORM);
    expect(upToTheTop()).toEqual(LEVELS); expect(at).toBe(0);
  });
  it('goes back to the queue that a page was opened from, as it was left', () => { direct('/tasks?view=late'); go(FORM); expect(back(parentOf(FORM)!)).toBe('/tasks?view=late'); });
  it('goes to this member and not to another one that was open before', () => { direct('/o/member/22222222-2222-4222-8222-222222222222?tab=assessments'); go(FORM); expect(back(parentOf(FORM)!)).toBe(`/o/member/${ID}?tab=assessments`); });
  it('keeps nothing of what was searched for after a reload', () => { direct('/o/member?q=sam'); expect([...kept.values()].join()).not.toContain('sam'); });
});
