// Every text a member can read stands once, in both languages, in the catalog made from the code (NFR-177, 182, 190). `npm run texts` writes the catalog again after a change.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { glossaryProblems } from '../../src/modules/languages/glossary.js';
import { PART_KEYS } from '../../src/modules/languages/parts.js';
import { collect, filesOf, readTexts, strayTexts, typedInPages, typedTexts, written } from '../../src/scripts/member-texts.js';
import { NOT_MEMBERS } from '../../src/modules/languages/parts.js';

const root = new URL('../../..', import.meta.url).pathname; const { texts, nowhere } = collect(root);
describe('texts for members', () => {
  it('are all in the catalog, and the catalog is current', () => { expect(nowhere, 'files with Spanish that belong to no part: modules/languages/parts.ts').toEqual([]); expect(readFileSync(`${root}/api/src/modules/languages/texts.json`, 'utf8') === written(texts), 'run npm run texts').toBe(true); });
  it('have both languages, and a key of their own', () => { expect(texts.filter((t) => !t.en || !t.es).map((t) => t.key)).toEqual([]); expect(new Set(texts.map((t) => t.key)).size).toBe(texts.length); for (const p of PART_KEYS) expect(texts.some((t) => t.part === p), p).toBe(true); });
  it('keep to the glossary', () => { expect(texts.flatMap((t) => glossaryProblems(t.en, t.es).map((p) => `${t.key}: ${p}: ${t.es}`))).toEqual([]); });
  it('stand nowhere outside a pair', () => {
    expect(filesOf(root).filter((f) => !NOT_MEMBERS.has(f)).flatMap((f) => strayTexts(f, readFileSync(`${root}/${f}`, 'utf8')).map((s) => `${f}: ${s}`))).toEqual([]);
    expect(typedInPages(root), 'words typed straight into a page of members').toEqual([]);
  });
  it('mark as critical what is signed, legal or about safety', () => { for (const k of ['site.call988', 'site.closeAccount', 'site.stopConsentSure']) expect(texts.find((t) => t.key === k)?.critical, k).toBe(true); });
});
describe('the reader of the code', () => {
  it('finds each way of writing two languages', () => {
    const read = (s: string) => readTexts('web/src/portal/x.tsx', s).map(({ en, es }) => [en, es]);
    expect(read("const W = { en: { a: 'Hello', n: (d: string) => `By ${d}` }, es: { a: 'Hola', n: (d: string) => `Para el ${d}` } };")).toEqual([['Hello', 'Hola'], ['By {d}', 'Para el {d}']]);
    expect(read("const x = lang === 'es' ? 'Cita' : 'Appointment';")).toEqual([['Appointment', 'Cita']]); expect(read("const l = lang === 'es' ? 'es-US' : 'en-US';")).toEqual([]);
  });
  it('sees words typed into a page', () => { expect(typedTexts('x.tsx', '<Button title="Close it">Send it</Button>')).toEqual(['Close it', 'Send it']); expect(typedTexts('x.tsx', '<Button title={t.close}>{t.send}</Button>')).toEqual([]); });
});
