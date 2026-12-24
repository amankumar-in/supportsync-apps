// Reads XML from outside. Document types and entities a file defines for itself are refused before parsing, so a hostile
// file can neither expand without end nor point at anything on this server.
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { badRequest } from '../../lib/errors.js';

export type Node = { [key: string]: unknown };
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', removeNSPrefix: true, parseTagValue: false, parseAttributeValue: false, trimValues: true, processEntities: true, maxNestedTags: 200 });

export function readXml(text: string): Node {
  const body = text.replace(/^\uFEFF/, '');
  if (/<!DOCTYPE|<!ENTITY/i.test(body)) throw badRequest('This file defines its own document type, so it isn’t safe to open.');
  const valid = XMLValidator.validate(body);
  if (valid !== true) throw badRequest(`This file is not complete XML (line ${valid.err.line}). Ask the sender for a new copy.`);
  return parser.parse(body) as Node;
}
/** Children of a tag, always as a list. */
export const all = (node: unknown, ...path: string[]): Node[] => {
  let level: unknown[] = [node];
  for (const key of path) level = level.flatMap((n) => { const v = n && typeof n === 'object' ? (n as Node)[key] : undefined; return v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]; });
  return level.map((n) => (typeof n === 'object' && n !== null ? n as Node : { '#text': String(n) }));
};
export const one = (node: unknown, ...path: string[]): Node | undefined => all(node, ...path)[0];
export const attr = (node: unknown, name: string): string | null => { const v = (node as Node | undefined)?.[`@${name}`]; return v === undefined || v === null || v === '' ? null : String(v); };
/** All the words inside a tag and its children, in order as far as the parser keeps it. */
export function textOf(node: unknown): string {
  if (node === undefined || node === null) return '';
  if (typeof node !== 'object') return String(node);
  if (Array.isArray(node)) return node.map(textOf).filter(Boolean).join(' ');
  return Object.entries(node).filter(([k]) => !k.startsWith('@')).map(([, v]) => textOf(v)).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}
