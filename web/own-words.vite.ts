// Finds the texts in our screens that name a member, care manager, episode or site and wraps them, so that an agency can have its own words (src/lib/own-words.ts).
// Only what is written in the code is wrapped: keys, addresses, class names, comparisons and everything that comes from the server stay as they are.
import { parseSync, type Plugin } from 'vite';
import { holdsNoun } from './src/lib/nouns';

interface Node { type: string; start: number; end: number; [key: string]: unknown }
const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && typeof (v as Node).type === 'string';
/** Names whose value is never read by a person. */
const CODE_NAMES = new Set(['className', 'rootClassName', 'popupClassName', 'key', 'id', 'name', 'to', 'href', 'src', 'htmlFor', 'path', 'object', 'dataIndex', 'rowKey', 'field', 'icon', 'permission', 'queryKey']);
const CODE_CALLS = new Set(['includes', 'startsWith', 'endsWith', 'indexOf', 'lastIndexOf', 'split', 'has', 'get', 'delete', 'getItem', 'setItem', 'removeItem', 'closest', 'querySelector', 'querySelectorAll', 'addEventListener', 'removeEventListener', 'RegExp', 'Error', 'warn', 'error', 'log', 'can', 'field', 'picklist', 'object', 'option', 'useRecord', 'invalidate']);
/** A text for people has a space or begins with a capital. The rest is a key ("member"). */
const forPeople = (text: string) => (/\s/.test(text) || /^[A-Z]/.test(text)) && holdsNoun(text);
/** JSX leaves out line breaks and the spaces around them. */
const jsxWords = (raw: string) => { const lines = raw.split(/\r?\n/); return lines.map((l, i) => { let t = l.replace(/\t/g, ' '); if (i > 0) t = t.replace(/^ +/, ''); if (i < lines.length - 1) t = t.replace(/ +$/, ''); return t; }).filter(Boolean).join(' '); };
const nameOf = (n: unknown) => (isNode(n) ? String(n.name ?? n.value ?? (isNode(n.property) ? n.property.name : '')) : '');

export function wrapOwnWords(code: string, id: string): string | null {
  if (!holdsNoun(code) || code.includes('@standard-words')) return null; const { program, errors } = parseSync(id, code); if (errors.length) return null;
  const cuts: Array<{ start: number; end: number; text: string }> = []; const wrap = (text: string) => `__w(${JSON.stringify(text)})`;
  /** What a screen shows between its tags, also when it chooses between two words: {n === 1 ? 'member' : 'members'}. */
  const shown = (node: Node): void => { if (node.type === 'Literal' && typeof node.value === 'string' && holdsNoun(node.value)) cuts.push({ start: node.start, end: node.end, text: wrap(node.value) }); else if (node.type === 'ConditionalExpression') { visit(node.test as Node, false); shown(node.consequent as Node); shown(node.alternate as Node); } else if (node.type === 'LogicalExpression') { visit(node.left as Node, false); shown(node.right as Node); } else visit(node, false); };
  const visit = (node: Node, inJsx: boolean): void => {
    switch (node.type) {
      case 'ImportDeclaration': case 'ExportAllDeclaration': case 'ImportExpression': case 'TaggedTemplateExpression': return;
      case 'ExportNamedDeclaration': if (isNode(node.declaration)) visit(node.declaration, false); return;
      case 'TSAsExpression': case 'TSSatisfiesExpression': case 'TSNonNullExpression': case 'TSInstantiationExpression': visit(node.expression as Node, inJsx); return;
      case 'Literal': if (typeof node.value === 'string' && forPeople(node.value)) cuts.push({ start: node.start, end: node.end, text: inJsx ? `{${wrap(node.value)}}` : wrap(node.value) }); return;
      case 'JSXElement': case 'JSXFragment': if (isNode(node.openingElement)) visit(node.openingElement, false); for (const c of node.children as Node[]) if (c.type === 'JSXExpressionContainer') shown(c.expression as Node); else visit(c, false); return;
      case 'JSXText': { const text = jsxWords(String(node.value)); if (holdsNoun(text)) cuts.push({ start: node.start, end: node.end, text: `{${wrap(text)}}${'\n'.repeat(String(node.raw).split('\n').length - 1)}` }); return; }
      case 'TemplateLiteral': {
        for (const q of node.quasis as Array<Node & { value: { cooked: string } }>) if (forPeople(q.value.cooked)) { const from = code.charAt(q.start) === '`' || code.charAt(q.start) === '}' ? q.start + 1 : q.start; const raw = (q.value as unknown as { raw: string }).raw; const at = code.indexOf(raw, from); if (at < 0 || at > from + 1) continue; cuts.push({ start: at, end: at + raw.length, text: `\${${wrap(q.value.cooked)}}` }); }
        for (const e of node.expressions as Node[]) visit(e, false); return;
      }
      case 'JSXAttribute': if (CODE_NAMES.has(nameOf(node.name)) || /^data-/.test(nameOf(node.name))) return; if (isNode(node.value)) visit(node.value, node.value.type === 'Literal'); return;
      case 'Property': case 'PropertyDefinition': if (node.computed && isNode(node.key)) visit(node.key, false); if (!node.computed && CODE_NAMES.has(nameOf(node.key))) return; if (isNode(node.value)) visit(node.value, false); return;
      case 'MemberExpression': visit(node.object as Node, false); return;
      case 'BinaryExpression': if (['===', '!==', '==', '!=', 'in'].includes(String(node.operator))) { for (const side of [node.left, node.right]) if (isNode(side) && side.type !== 'Literal') visit(side, false); return; } break;
      case 'SwitchCase': for (const s of node.consequent as Node[]) visit(s, false); return;
      case 'ExpressionStatement': if (node.directive) return; break;
      case 'CallExpression': case 'NewExpression': if (CODE_CALLS.has(nameOf(node.callee))) { visit(node.callee as Node, false); for (const a of node.arguments as Node[]) if (a.type !== 'Literal' && a.type !== 'TemplateLiteral') visit(a, false); return; } break;
      default: if (node.type.startsWith('TS')) return;
    }
    for (const [key, value] of Object.entries(node)) { if (key === 'typeAnnotation' || key === 'typeArguments' || key === 'typeParameters' || key === 'returnType') continue; if (Array.isArray(value)) { for (const v of value) if (isNode(v)) visit(v, false); } else if (isNode(value)) visit(value, false); }
  };
  visit(program as unknown as Node, false); if (!cuts.length) return null;
  let out = code; for (const c of cuts.sort((a, b) => b.start - a.start)) out = out.slice(0, c.start) + c.text + out.slice(c.end);
  // On the same line, so that line numbers stay right.
  return `import { w as __w } from '/src/lib/own-words.ts'; ${out}`;
}

export const ownWords = (): Plugin => ({
  name: 'own-words', enforce: 'pre',
  // SupportSync's own pages (the console, the public site) are not an agency's.
  transform(code, id) { const file = id.split('?')[0]!.replace(/\\/g, '/'); if (!/\/src\/.*\.tsx?$/.test(file) || /\/node_modules\/|\/src\/(console|public)\/|\/lib\/(nouns|own-words)\.ts$/.test(file)) return null; const made = wrapOwnWords(code, file); return made ? { code: made, map: null } : null; },
});
