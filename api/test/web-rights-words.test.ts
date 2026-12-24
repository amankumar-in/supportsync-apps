// The Spanish about a member's rights at a real agency (COMP-013): in English until a named person's reading of it is approved. The catalog holds every word the two cards use, in that part.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { rightsWords } from '../../web/src/portal/rights-words';
import { STRINGS } from '../../web/src/portal/strings';

describe('Spanish words about rights', () => {
  it('are read as one part', () => {
    const texts = JSON.parse(readFileSync(new URL('../src/modules/languages/texts.json', import.meta.url), 'utf8')) as Array<{ key: string; part: string }>; const rights = texts.filter((t) => t.part === 'rights');
    const used = [...readFileSync(new URL('../../web/src/portal/rights.tsx', import.meta.url), 'utf8').matchAll(/\bt\.([a-zA-Z]+)/g)].map((m) => m[1]!).filter((k) => k in STRINGS.en); const general = ['cancel', 'close', 'send', 'checked', 'inEnglish'];
    expect([...new Set(used)].filter((k) => !general.includes(k) && !rights.some((t) => t.key === `site.${k}` || t.key.startsWith(`site.${k}.`)))).toEqual([]);
  });
  it('are shown only when they are approved', () => {
    expect(rightsWords('es', true)).toMatchObject({ lang: 'es', inEnglish: false }); expect(rightsWords('es', false)).toMatchObject({ lang: 'en', inEnglish: true }); expect(rightsWords('es', undefined).t).toBe(STRINGS.en); expect(rightsWords('en', false).inEnglish).toBe(false);
  });
});
