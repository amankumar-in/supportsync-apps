import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { errorIn, spanishFor, spanishSentences } from '../../src/lib/spanish.js';

const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') && !p.endsWith('spanish.ts') ? [p] : []; });

describe('Spanish answers', () => {
  it('has no translation of a sentence the server no longer says', () => {
    const source = files(join(import.meta.dirname, '../../src')).map((f) => readFileSync(f, 'utf8')).join('\n');
    expect(spanishSentences.filter((s) => !source.includes(s))).toEqual([]);
  });
  it('covers every sentence a signer can be refused with', () => {
    const source = readFileSync(join(import.meta.dirname, '../../src/modules/documents/esign.ts'), 'utf8');
    const publicPart = [...source.matchAll(/export async function public\w+[\s\S]*?\n}\n/g)].map((m) => m[0]).join('\n');
    const said = [...publicPart.matchAll(/(?:badRequest|conflict)\('((?:[^'\\]|\\.)*)'\)/g)].map((m) => m[1]!);
    expect(said.length).toBeGreaterThan(10);
    expect(said.filter((s) => !spanishFor(s) && !s.startsWith('To sign on this screen'))).toEqual([]);
  });
  it('never answers a Spanish page in English', () => {
    expect(errorIn({ 'x-language': 'es' }, 'Something nobody translated.')).toMatch(/No se pudo completar/);
    expect(errorIn({}, 'Something nobody translated.')).toBe('Something nobody translated.');
    expect(errorIn({ 'x-language': 'es' }, 'Choose one answer for “¿Podemos llamarle?”.')).toBe('Elija una respuesta para “¿Podemos llamarle?”.');
  });
});
