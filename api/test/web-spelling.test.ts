// The spell check of text fields: what counts as a word, what is marked, and that the words of health care are known without letting everyday slips pass.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { marksOf, plain, wordsOf } from '../../web/src/lib/spelling/words.js';

const web = path.resolve(import.meta.dirname, '../../web'); const from = createRequire(path.join(web, 'package.json')); const { default: nspell } = (await import(from.resolve('nspell'))) as { default: (aff: string, dic: string) => { correct(w: string): boolean; suggest(w: string): string[]; add(w: string): void } };
const dictionary = path.dirname(from.resolve('dictionary-en')); const medical = readFileSync(path.join(web, 'src/lib/spelling/medical-words.txt'), 'utf8').trim().split('\n');
const spell = nspell(readFileSync(path.join(dictionary, 'index.aff'), 'utf8'), readFileSync(path.join(dictionary, 'index.dic'), 'utf8')); for (const w of medical) spell.add(w);
const marked = (text: string, own: string[] = [], caret: number | null = null) => { const words = wordsOf(text, caret); return marksOf(words, new Set(words.map((w) => plain(w.word)).filter((w) => !spell.correct(w))), new Set(own)).map((m) => text.slice(m.start, m.end)); };

describe('spell check', () => {
  it('marks slips and leaves medicines, names, codes, links and abbreviations alone', () => {
    expect(marked('Member recieved lisinopril 10mg and metformin from Zztestina at the clinic. Has dyspnea, no edema. See https://exmple.test/abcd, mail zzz@exmpl.test, .fupp #tagg {{memberr}} E11.9 PHQ9 ECM.')).toEqual(['recieved']);
    expect(marked('Telehealth visit with the promotora about polypharmacy, a nebulizer, and the member’s meds. She doesn’t want rehab.')).toEqual([]);
    expect(marked('The appointmnt is tomorow at the houseng office.')).toEqual(['appointmnt', 'tomorow', 'houseng']);
  });
  it('waits for the word that is being typed, keeps to the person’s own dictionary, and marks nothing in another language', () => {
    const text = 'We talked about housin'; expect(marked(text, [], text.length)).toEqual([]); expect(marked(text)).toEqual(['housin']); expect(marked('Went to the zzclub today', ['zzclub'])).toEqual([]);
    expect(marked('La señora dijo que tiene mucho dolor de cabeza y quiere hablar con la enfermera mañana')).toEqual([]);
  });
  it('offers the medicine that was meant', () => { for (const [slip, word] of [['lisinpril', 'lisinopril'], ['metforman', 'metformin'], ['atorvastatn', 'atorvastatin'], ['dispnea', 'dyspnea'], ['refferal', 'referral']] as const) expect(spell.suggest(slip)[0], slip).toBe(word); });
  it('holds no everyday slip among the medical words', () => { const list = new Set(medical); expect(medical.length).toBeGreaterThan(15_000); for (const w of 'recieve recieved seperate occured adress definately apointment medicaton assesment transportaion housng famly docter perscription insurence diabetis hypertention tommorow untill schedual wich thier becuase'.split(' ')) expect(list.has(w), w).toBe(false); });
});
