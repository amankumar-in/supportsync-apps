/** Hands the values of styles/design.css to code that needs them as words and numbers (theme.ts, for Ant Design), as `virtual:design-values`, so that each is written once. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

export type Values = Record<string, string>;
export type DesignValues = Record<'plain' | 'soft', Record<'light' | 'dark', Values>>;

const FILE = fileURLToPath(new URL('./src/styles/design.css', import.meta.url));

/** The `--ss-…` names of the four looks, as the browser would work them out on a wide screen: the blocks for narrow screens stay with the style sheet. */
export function designValues(css: string): DesignValues {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, ''); const blocks = new Map<string, Values>();
  let depth = 0; let start = 0; let selector = '';
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '{') { if (depth === 0) { selector = text.slice(start, i).trim(); start = i + 1; } depth += 1; }
    else if (text[i] === '}') {
      depth -= 1; if (depth !== 0) continue;
      if (selector.startsWith(':root')) {
        const into = blocks.get(selector) ?? {}; blocks.set(selector, into);
        for (const [, name, value] of text.slice(start, i).matchAll(/(--ss-[\w-]+)\s*:\s*((?:url\("[^"]*"\)|[^;])+)/g)) into[name!] = value!.trim();
      }
      start = i + 1;
    }
  }
  const look = (soft: boolean, dark: boolean): Values => {
    const all: Values = Object.assign({}, blocks.get(':root'), dark ? blocks.get(":root[data-theme='dark']") : {},
      soft ? blocks.get(":root[data-finish='soft']") : {}, soft && dark ? blocks.get(":root[data-finish='soft'][data-theme='dark']") : {});
    const work = (value: string): string => value.replace(/var\((--ss-[\w-]+)\)/g, (whole, name: string) => (all[name] === undefined ? whole : work(all[name]!)));
    return Object.fromEntries(Object.entries(all).map(([name, value]) => [name, work(value)]));
  };
  return { plain: { light: look(false, false), dark: look(false, true) }, soft: { light: look(true, false), dark: look(true, true) } };
}

export const designValuesPlugin = (): Plugin => ({
  name: 'design-values',
  resolveId: (id) => (id === 'virtual:design-values' ? '\0virtual:design-values' : null),
  load(id) {
    if (id !== '\0virtual:design-values') return null;
    this.addWatchFile(FILE);
    return `export default ${JSON.stringify(designValues(readFileSync(FILE, 'utf8')))};`;
  },
});
