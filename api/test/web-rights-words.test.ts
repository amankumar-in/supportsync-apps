// The Spanish about a member's rights at a real agency (COMP-013): only the words a named person read.
import { describe, expect, it } from 'vitest';
import { fingerprint, rightsPairs, rightsWords } from '../../web/src/portal/rights-words';
import { STRINGS } from '../../web/src/portal/strings';

describe('Spanish words about rights', () => {
  const pairs = rightsPairs(); const print = fingerprint(pairs);
  it('has both languages for every word, gaps included', () => { expect(pairs.length).toBeGreaterThan(55); for (const p of pairs) { expect(p.en, p.key).not.toMatch(/undefined|^$/); expect(p.es, p.key).not.toMatch(/undefined|^$/); } });
  it('covers every word the two cards use', async () => {
    const used = [...(await import('node:fs')).readFileSync(new URL('../../web/src/portal/rights.tsx', import.meta.url), 'utf8').matchAll(/\bt\.([a-zA-Z]+)/g)].map((m) => m[1]!).filter((k) => k in STRINGS.en); const general = ['cancel', 'close', 'send', 'checked', 'inEnglish'];
    expect([...new Set(used)].filter((k) => !general.includes(k) && !pairs.some((p) => p.key === k || p.key.startsWith(`${k}.`)))).toEqual([]);
  });
  it('is Spanish only for exactly the words that were read', () => {
    expect(print).toMatch(/^[0-9a-f]{14}$/); expect(rightsWords('es', print)).toMatchObject({ lang: 'es', inEnglish: false }); expect(rightsWords('es', 'any').t).toBe(STRINGS.es); expect(rightsWords('es', null)).toMatchObject({ lang: 'en', inEnglish: true }); expect(rightsWords('en', null).inEnglish).toBe(false);
    expect(fingerprint(pairs.map((p, i) => (i ? p : { ...p, es: `${p.es}.` })))).not.toBe(print);
  });
});
