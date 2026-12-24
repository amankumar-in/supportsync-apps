// Every label named in the help manual is on a screen, and every screen in the menu opens a topic.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const web = path.resolve(import.meta.dirname, '../../web/src'); const files: string[] = [];
const walk = (dir: string) => { for (const n of readdirSync(dir)) { const f = path.join(dir, n); if (statSync(f).isDirectory()) { if (n !== 'help') walk(f); } else if (/\.tsx?$/.test(n)) files.push(f); } };
walk(web); const screens = files.map((f) => readFileSync(f, 'utf8')).join('\n') + readdirSync(path.resolve(import.meta.dirname, '../src/objects')).map((f) => readFileSync(path.resolve(import.meta.dirname, '../src/objects', f), 'utf8')).join('\n')
  // Step pages take the names of their buttons from the server.
  + ['workforce/objects-people.ts', 'scheduling/events.ts', 'clinical/tcs.ts', 'eligibility/reviews.ts', 'meds/clinical-orders.ts', 'meds/med-orders.ts', 'compliance/requests.ts', 'compliance/amendments.ts', 'compliance/grievances.ts', 'workforce/objects-people.ts'].map((f) => readFileSync(path.resolve(import.meta.dirname, '../src/modules', f), 'utf8')).join('\n');
const { ARTICLES, articleFor, searchHelp } = await import('../../web/src/modules/help/articles.js');
describe('help manual', () => {
  it('names only labels that exist', () => {
    const missing: string[] = []; for (const a of ARTICLES) for (const p of a.parts) for (const t of [...(p.steps ?? []), ...(p.text ?? [])]) for (const [, label] of t.matchAll(/\*\*(.+?)\*\*/g)) if (!screens.includes(label!)) missing.push(`${a.id}: ${label}`); expect(missing).toEqual([]);
  });
  it('opens at the topic of the screen and finds by other words', () => { expect(articleFor('/billing/month-close')?.id).toBe('month'); expect(articleFor('/o/member/123')?.id).toBe('member'); expect(articleFor('/reports/quality/x')?.id).toBe('quality'); expect(articleFor('/nowhere')).toBeNull(); expect(searchHelp('835 check')[0]!.id).toBe('payments'); expect(searchHelp('zzzz')).toEqual([]); expect(new Set(ARTICLES.map((a) => a.id)).size).toBe(ARTICLES.length); });
});
