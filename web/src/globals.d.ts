/// <reference types="vite/client" />
declare const __RELEASE__: string;
declare module 'nspell' { export default function nspell(aff: string, dic: string): { correct(word: string): boolean; suggest(word: string): string[]; add(word: string): void } }
