// The status of an appointment is read in one place on the web and in one on the server, so an agency's own status ("In the lobby") never reads differently from page to page.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../..');
const files = (dir: string): string[] => readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
const all = [...files('web/src'), ...files('api/src')].map((f) => ({ f, text: readFileSync(path.join(root, f), 'utf8') }));

it('names the status of an appointment only through visitStatus and useVisitStatus', () => {
  // A list of the fixed values to choose from is something else: it maps over them.
  const past = all.filter(({ f }) => !f.endsWith('lib/visit-status.ts') && !f.endsWith('platform/engine.ts')).filter(({ text }) => /\b(?:option|label|words|pick|word)\('appointment_status', (?!s\b)/.test(text)).map((x) => x.f);
  expect(past).toEqual([]);
});
it('writes no text for staff from the registry’s own names of the values', () => {
  const past = all.filter(({ f, text }) => /modules\/(?:casework|scheduling|clinical|members|tasks|home|intake|meds)\//.test(f) && /getPicklist\([^)]*\)\?*\.options\.find\([^)]*\)\?*\.label/.test(text)).map((x) => x.f); expect(past).toEqual([]);
});
