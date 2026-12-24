// Snippets in a formatted box. In a file of its own, because the formatted editor is loaded only where somebody writes in one.
import { Extension, InputRule } from '@tiptap/core';
import { wordsOfSnippet } from './snippets';

/** The same in a formatted box (email, activity note, document): each line of the snippet is its own line. */
export const SnippetKeys = Extension.create({
  name: 'snippetKeys',
  addInputRules() {
    return [new InputRule({
      find: /(?:^|\s)#([a-z][a-z0-9_-]*) $/i,
      handler: ({ state, range, match }) => {
        const words = wordsOfSnippet(match[1]!); if (words === undefined) return null;
        const { schema } = state; const lines = `${words} `.split('\n');
        const nodes = schema.nodes.hardBreak ? lines.flatMap((line, i) => [...(i ? [schema.nodes.hardBreak!.create()] : []), ...(line ? [schema.text(line)] : [])]) : [schema.text(lines.join(' '))];
        state.tr.replaceWith(range.from + match[0].indexOf('#'), range.to, nodes);
      },
    })];
  },
});
