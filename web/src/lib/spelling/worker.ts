// The dictionary, beside the page so that typing never waits for it: plain English (dictionary-en) and the words of health care. No text leaves the computer.
import nspell from 'nspell';
import aff from '../../../node_modules/dictionary-en/index.aff?raw';
import dic from '../../../node_modules/dictionary-en/index.dic?raw';
import medical from './medical-words.txt?raw';

export type Ask = { id: number; check: string[] } | { id: number; suggest: string };
export interface Answer { id: number; words: string[] }

const spell = nspell(aff, dic); for (const word of medical.split('\n')) if (word) spell.add(word);
self.onmessage = (e: MessageEvent<Ask>) => {
  const ask = e.data; const words = 'check' in ask ? ask.check.filter((w) => !spell.correct(w)) : spell.suggest(ask.suggest).slice(0, 5);
  self.postMessage({ id: ask.id, words } satisfies Answer);
};
